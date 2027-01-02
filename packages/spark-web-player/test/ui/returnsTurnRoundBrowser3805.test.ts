// @vitest-environment node
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Shot, Shown } from "./harness/returningPage";
import { VM_IN_PAGE } from "./harness/vmInPage";

const LEAVE_MS = 600;
const ARRIVE_MS = 300;
const FRAME_MS = 17;
const START_MS = 250;

const PEOPLE = `define character.mia {
  name = "MIA"
}

define character.sam {
  name = "SAM"
}
`;

const FADE = `opacity = 1
  transition = "opacity ${ARRIVE_MS}ms linear"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0, transition_duration = "${LEAVE_MS}ms" }`;

const CARD = `position = "absolute"
  top = "20px"
  left = "20px"
  width = "120px"
  height = "160px"
  background = "rgb(0, 128, 0)"`;

const card = (name: string, look = FADE, extra = "", layout = "main") => `override style.${layout} {
  (>> ${name}) {
    ${CARD}
    ${look}
    ${extra}
  }
}
`;

const menuCard = (look = FADE) => `define style.menu {
  ${CARD}
  ${look}
}
`;

const scene = (lines: string) => `scene start
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line}`)
  .join("\n")}
end
`;

const stage = ({ swap = "", inside = "portrait #clear { image }", look = FADE, extra = "", lines = "", beside = "" }) => `${PEOPLE}
replace layout stage {
  cast ${swap} {
    template.actor {
      ${inside}
    }
  }
}

replace layout main {
  ${beside}
}

override style.cast {
  position = "absolute"
  inset = "0"
}

${card("actor", look, 'margin = "0"\n  z_index = "auto"', "stage")}
${extra}
${scene(
  lines ||
    `mia: [[show portrait mia@happy]] <speed=0>Follow me.
sam: [[show portrait sam@calm]] <speed=0>Where to?
mia: [[show portrait mia@angry]] <speed=0>Through the window.
sam: [[show portrait sam@calm]] <speed=0>After you.`,
)}`;

const HALL = `store on = true
store items = {1, 2}

replace layout main {
  hall {
    if on then
      badge { text "Badge" }
    end
    for n in items do
      item { text "{n}" }
    end
  }
  content #kind=action #clear { text }
}

override style.main {
  (>> hall) {
    position = "relative"
    display = "block"
    width = "300px"
    height = "300px"
  }
}
`;

const MENU = `override config.ui {
  layouts_initial = { "main", "menu" }
}

replace layout main {
  content #kind=action #clear { text }
}

layout menu {
  text "Menu"
}
`;

let outDir: string;
let browser: Browser;
let css: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), "returns-"));
  await build({
    entryPoints: [resolve(__dirname, "harness/returningPage.ts")],
    bundle: true,
    define: VM_IN_PAGE,
    format: "iife",
    outfile: join(outDir, "page.js"),
    loader: { ".svg": "text", ".css": "text", ".html": "text", ".yaml": "text", ".sd": "text", ".luau": "text" },
    logLevel: "silent",
  });
  writeFileSync(join(outDir, "page.html"), `<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="page.js"></script></body>`);
  css = readFileSync(resolve(__dirname, "../../src/spark-web-player.css"), "utf8");
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  rmSync(outDir, { recursive: true, force: true });
}, 60_000);

const call = <T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(({ name, args }) => (window as any).leavingProbe[name](...args), { name, args }) as Promise<T>;

const inPage = async (source: string, run: (page: Page) => Promise<void>, play = true) => {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(pathToFileURL(join(outDir, "page.html")).href);
    await page.waitForFunction(() => "leavingProbe" in window);
    await call(page, "boot", source, css, play);
    if (play) {
      await call(page, "settled");
    }
    await run(page);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
};

interface Quick {
  clicks?: number;
  below?: number;
  properties?: string[];
  busy?: number;
  last?: string;
  during?: string;
  half?: boolean;
  after?: number;
  timed?: boolean;
  over?: boolean;
}

const quickly = async (page: Page, selector: string, options: Quick = {}) => {
  const { shots, turns, missed } = await call<{ shots: Shot[]; turns: number[]; missed?: string }>(page, "quickly", selector, options);
  const told = shots
    .map(({ at, seen }, i) => `${i}${turns.includes(i) ? "*" : ""}: ${Math.round(at)} ${seen.map((each) => `${each.id}/${each.name}/${each.picture ?? ""}@${each.shown.toFixed(3)}${each.leaving ? "-" : ""} ${Object.values(each.look).join(";")} ${each.width.toFixed(1)}+${each.left.toFixed(1)}`).join(" | ")}`)
    .join("\n");
  expect(missed, told).toBeUndefined();
  return { shots, turns, told };
};

const of = (shots: readonly Shot[], name: string): Shown[][] => shots.map(({ seen }) => seen.filter((each) => each.name === name));

const turnsRound = (shots: readonly Shot[], name: string, told: string, leaveMs = LEAVE_MS, arriveMs = ARRIVE_MS): { old: Shown; back: Shown } => {
  const own = of(shots, name);
  for (const seen of own) {
    expect(seen.length, told).toBeLessThan(2);
  }
  const first = own.find((seen) => seen.length > 0)![0]!.id;
  const at = own.findIndex(([seen]) => seen !== undefined && seen.id !== first);
  expect(at, told).toBeGreaterThan(0);
  const [old, back] = [own[at - 1]![0]!, own[at]![0]!];
  expect(old, told).toBeDefined();
  expect(old.shown, told).toBeGreaterThan(0.05);
  const passed = shots[at]!.at - shots[at - 1]!.at;
  expect(back.shown, told).toBeGreaterThan(old.shown - passed / leaveMs - 0.02);
  expect(back.shown, told).toBeLessThan(old.shown + (passed + FRAME_MS) / arriveMs + 0.02);
  const after = own.slice(at).map(([seen]) => seen!);
  after.forEach((seen, i) => {
    expect(seen?.id, told).toBe(back.id);
    expect(seen.shown, told).toBeGreaterThanOrEqual((after[i - 1]?.shown ?? 0) - 0.001);
  });
  expect(after.at(-1)!.shown, told).toBe(1);
  return { old, back };
};

describe("in Chromium, what comes back while it is leaving turns round from the look it has (#3805)", () => {
  test("a character in a cast, in the new pose from the first frame", async () => {
    await inPage(stage({}), async (page) => {
      const { shots, told } = await quickly(page, ".actor");
      const { old, back } = turnsRound(shots, "mia", told);
      expect(old.picture, told).toBe("happy");
      expect(back.picture, told).toBe("angry");
      expect(of(shots, "mia").flat().filter(({ id, picture }) => id === back.id && picture !== "angry"), told).toEqual([]);
    });
  }, 60_000);

  test("a character that comes back, goes and comes back again before the first motion has ended", async () => {
    await inPage(stage({}), async (page) => {
      const { shots, turns, told } = await quickly(page, ".actor", { clicks: 3 });
      const last = shots.slice(turns[2]!);
      expect(of(shots, "mia").every((seen) => seen.length < 2), told).toBe(true);
      expect(of(shots, "sam").every((seen) => seen.length < 2), told).toBe(true);
      expect(last.at(-1)!.seen.map(({ name, shown }) => [name, shown]), told).toEqual([["sam", 1]]);
      turnsRound(shots, "sam", told);
    });
  }, 60_000);

  test("a character in a cast that waits comes back at once", async () => {
    await inPage(stage({ swap: "#swap=wait" }), async (page) => {
      const { shots, told } = await quickly(page, ".actor");
      turnsRound(shots, "mia", told);
      expect(Math.max(0, ...of(shots, "sam").flat().map(({ shown }) => shown)), told).toBe(0);
    });
  }, 60_000);

  test.each([
    ["beside it, with no sound delay", "beside", 0],
    ["beside it, with 250 ms of sound delay", "beside", 250],
    ["in it, with no sound delay", "within", 0],
    ["in it, with 250 ms of sound delay", "within", 250],
  ])("a character that comes back in a cast that waits, on a line whose words are %s, takes over in one frame as the words start", async (_, words, latency) => {
    const said = "content.said #kind=dialogue #clear { text }";
    const lines = `mia: [[show portrait mia@happy]] <speed=0>Follow me.
sam: [[show portrait sam@calm]] <speed=0>Where to?
mia: [[show portrait mia@angry]] Through the window.`;
    const inside = `portrait #clear { image }${words === "within" ? `\n      ${said}` : ""}`;
    await inPage(stage({ swap: "#swap=wait", lines, inside, beside: words === "beside" ? said : "" }), async (page) => {
      await call(page, "holdLines", latency);
      const { shots, turns, told } = await quickly(page, ".actor");
      const { back } = turnsRound(shots, "mia", told);
      const heard = shots[turns[1]! - 1]!.at + latency;
      const appears = shots.find(({ seen }) => seen.some(({ id }) => id === back.id))!.at;
      const typed = shots.slice(turns[1]!).find(({ words }) => words.startsWith("T"))?.at;
      const all = `appears ${appears - heard}, typed ${typed! - heard}\n${told}`;
      expect(typed, all).toBe(appears);
      expect(appears - heard, all).toBeGreaterThan(-FRAME_MS);
      expect(appears - heard, all).toBeLessThan(START_MS);
    });
  }, 60_000);

  test.each([
    ["the content of an `if`", "Badge", ".badge", "badge", "& on = false", "& on = true"],
    ["an item of a `for`", "1", ".item", "item", "& items = {2}", "& items = {1, 2}"],
  ])("%s", async (_, name, selector, style, goes, returns) => {
    const source = `${HALL}\n${card(style)}\n${scene(`<speed=0>One.\n${goes}\n<speed=0>Two.\n${returns}\n<speed=0>Three.`)}`;
    await inPage(source, async (page) => {
      const { shots, told } = await quickly(page, selector);
      turnsRound(shots, name, told);
    });
  }, 60_000);

  test("a layout closed and opened by two clicks", async () => {
    await inPage(`${MENU}\n${menuCard()}\n${scene("<speed=0>One.\n[[close menu]]\n<speed=0>Two.\n[[open menu]]\n<speed=0>Three.")}`, async (page) => {
      const { shots, told } = await quickly(page, ".menu");
      turnsRound(shots, "Menu", told);
    });
  }, 60_000);

  test("a layout closed and opened by two lines that follow each other", async () => {
    await inPage(`${MENU}\n${menuCard()}\n${scene("<speed=0>One.\n[[close menu]]\n[[open menu]]\n<speed=0>Two.")}`, async (page) => {
      const { shots, told } = await quickly(page, ".menu", { clicks: 1 });
      turnsRound(shots, "Menu", told);
      expect(Math.min(...of(shots, "Menu").map(([seen]) => seen!.shown)), told).toBeGreaterThan(0.7);
    });
  }, 60_000);

  test.each([
    ["with another picture", "guest { image }", ["[[show guest mia@happy]]", "[[hide guest]]", "[[show guest mia@angry]]"], "happy", "angry"],
    ["with the picture it had", "guest { image }", ["[[show guest mia@happy]]", "[[hide guest]]", "[[show guest]]"], "happy", "happy"],
    ["with the picture the line of its hide gave it", "guest { image }", ["[[show guest mia@happy]]", "[[show guest mia@angry]]\n[[hide guest]]", "[[show guest]]"], undefined, "angry"],
    ["with new words, once `#clear` has emptied it", "content.guest #kind=dialogue #clear { text }", ["mia: <speed=0>Hello.", "", "mia: <speed=0>Again."], null, null],
  ])("an element that a line shows again while it fades out, %s, takes its whole arrival from there (#4947)", async (_, inside, changes, hidden, shown) => {
    const lines = changes.map((change, i) => (change.startsWith("mia:") ? change : `${change}\n<speed=0>Line ${i}.`)).join("\n");
    const source = `${PEOPLE}
replace layout main {
  ${inside}
  content.told #kind=action #clear { text }
}

${card("guest")}
${scene(lines)}`;
    await inPage(source, async (page) => {
      const { shots, told } = await quickly(page, ".guest");
      const own = shots.map(({ at, seen }) => ({ ...seen[0]!, at }));
      const back = own.findIndex(({ presence }, i) => presence !== "hide" && own[i - 1]?.presence === "hide");
      expect(back, told).toBeGreaterThan(0);
      const old = own[back - 1]!;
      expect(old.shown, told).toBeGreaterThan(0.05);
      expect(old.shown, told).toBeLessThan(0.7);
      if (hidden !== undefined) {
        expect(old.picture, told).toBe(hidden);
      }
      own.slice(back).forEach((is, i) => {
        const was = own[back + i - 1]!;
        const fades = i === 0 ? (is.at - was.at) / LEAVE_MS : 0;
        const arrived = ((is.at - old.at) / ARRIVE_MS) * (1 - old.shown);
        expect(is.picture, told).toBe(shown);
        expect(is.shown, told).toBeGreaterThan(was.shown - fades - 0.02);
        expect(is.shown, told).toBeLessThan(old.shown + arrived + 0.05);
      });
      expect(own.at(-1)!.shown, told).toBe(1);
      expect(own.at(-1)!.presence, told).toBeNull();
    });
  }, 60_000);

  test.each([
    ["`[[hide]]`, at rest, whose `@hide` moves and widens it", "guest { image }", ["[[show guest mia@happy]]", "[[hide guest]]", "[[show guest]]"], false, `, left = "40px", width = "240px"`],
    ["`[[hide]]`, half arrived", "guest { image }", ["[[show guest mia@happy]]", "[[hide guest]]", "[[show guest]]"], true, ""],
    ["`#clear`, half arrived", "content.guest #kind=dialogue #clear { text }", ["mia: <speed=0>Hello.", "", "mia: <speed=0>Again."], true, ""],
  ])("an element that is held in its place, out of the flow, by %s goes on from the place and size it is drawn at (#4947)", async (_, inside, changes, half, leaves) => {
    const lines = [...(half ? ["<speed=0>Zero."] : []), ...changes.map((change, i) => (change.startsWith("mia:") ? change : `${change}\n<speed=0>Line ${i}.`))].join("\n");
    const source = `${PEOPLE}
replace layout main {
  hall {
    ${inside}
  }
  content.told #kind=action #clear { text }
}

override style.main {
  (>> hall) {
    display = "block"
    width = "400px"
    padding = "40px 0 0 100px"
  }
  (>> guest) {
    position = "relative"
    opacity = 1
    left = "0px"
    margin_left = "24px"
    width = "120px"
    height = "60px"
    background = "rgb(0, 128, 0)"
    transition = "all ${ARRIVE_MS}ms linear"
    (@initial) { opacity = 0, left = "-20px", margin_left = "0px", width = "40px" }
    (@hide) { opacity = 0, transition_duration = "${LEAVE_MS}ms"${leaves} }
  }
}

${scene(lines)}`;
    await inPage(source, async (page) => {
      const { shots, told } = await quickly(page, ".guest", { properties: ["position"], half, below: half ? 0.3 : 0.7 });
      const own = shots.map(({ at, seen }) => ({ ...seen[0]!, at }));
      const back = own.findIndex(({ presence }, i) => presence !== "hide" && own[i - 1]?.presence === "hide");
      expect(back, told).toBeGreaterThan(0);
      const [was, is, end] = [own[back - 1]!, own[back]!, own.at(-1)!];
      const passed = (is.at - was.at) / ARRIVE_MS;
      expect(was.look["position"], told).toBe("absolute");
      expect(end.width - was.width > 5, told).toBe(half);
      expect(Math.abs(is.left - was.left), told).toBeLessThan(44 * passed + 1);
      expect(Math.abs(is.width - was.width), told).toBeLessThan(96 * passed + 1);
      own.slice(back).forEach((each, i) => {
        const before = own[back + i - 1]!;
        expect(each.left, told).toBeGreaterThan(before.left - 0.6);
        expect(each.left, told).toBeLessThan(end.left + 0.6);
        expect(each.width, told).toBeGreaterThan(before.width - 0.6);
        expect(each.width, told).toBeLessThan(end.width + 0.6);
      });
      expect(end.shown, told).toBe(1);
    });
  }, 60_000);

  const HIDE_MS = 600;

  const arrives = (initial: string, transition = "opacity") => `opacity = 1
  transition = "${transition} ${ARRIVE_MS}ms linear"
  (@initial) { ${initial} }`;

  test.each([
    ["`over`, with another picture", "over 0.6s", "[[show guest mia@angry]]", "angry", FADE],
    ["`over`, with the picture it had", "over 0.6s", "[[show guest]]", "happy", FADE],
    ["`after` and `over`", "after 0.1s over 0.6s", "[[show guest mia@angry]]", "angry", FADE],
    ["`over`, by a picture that fades in", "over 0.6s", "[[show guest mia@angry over 0.4s]]", "angry", FADE],
    ["`with`", "with fadeaway", "[[show guest mia@angry]]", "angry", FADE],
    ["`over`, whose style has only a `@hide`", "over 0.6s", "[[show guest]]", "happy", FADE.replace("(@initial) { opacity = 0 }", "")],
    ["`over`, whose style has no `@hide`", "over 0.6s", "[[show guest]]", "happy", arrives("opacity = 0")],
    ["`over`, whose `@initial` stands elsewhere", "over 0.6s", "[[show guest]]", "happy", arrives(`opacity = 0, left = "-60px"`, "all")],
  ])("an element that a line shows again while a `[[hide]]` with %s fades it out takes its whole arrival from there (#4959)", async (_, clause, back, shown, look) => {
    const source = `${PEOPLE}
define animation.fadeaway {
  keyframes = { { opacity = 0 } }
  timing { duration = "600ms", easing = "linear", fill = "both" }
}

replace layout main {
  guest { image }
  content.told #kind=action #clear { text }
}

${card("guest", look)}
${scene(`[[show guest mia@happy]]
<speed=0>One.
[[hide guest ${clause}]]
<speed=0>Two.
${back}
<speed=0>Three.`)}`;
    await inPage(source, async (page) => {
      const { shots, turns, told } = await quickly(page, ".guest", { timed: true });
      const own = shots.map(({ at, seen }) => ({ ...seen[0]!, at }));
      const at = own.findIndex(({ shown }, i) => i >= turns[1]! && shown > own[i - 1]!.shown);
      expect(at, told).toBeGreaterThan(0);
      own.slice(turns[1]!).forEach((is, i) => {
        const was = own[turns[1]! + i - 1]!;
        expect(was.shown - is.shown, told).toBeLessThan((is.at - was.at) / HIDE_MS + 0.05);
      });
      const old = own[at - 1]!;
      expect(old.shown, told).toBeGreaterThan(0.05);
      expect(old.shown, told).toBeLessThan(0.7);
      own.slice(at).forEach((is, i) => {
        const was = own[at + i - 1]!;
        const arrived = ((is.at - old.at) / ARRIVE_MS) * (1 - old.shown);
        expect(is.picture, told).toBe(shown);
        expect(is.left, told).toBe(own[turns[0]! - 1]!.left);
        expect(is.shown, told).toBeGreaterThanOrEqual(was.shown - 0.001);
        expect(is.shown, told).toBeLessThan(old.shown + arrived + 0.05);
      });
      expect(own.at(-1)!.shown, told).toBe(1);
      expect(own.at(-1)!.presence, told).toBeNull();
    });
  }, 60_000);

  test.each([
    ["`[[hide]]`", "", 0],
    ["`[[hide]]`, on a busy page", "", 40],
    ["`[[hide]]` with `over`", "over 0.6s", 0],
    ["`[[hide]]` with `over`, on a busy page", "over 0.6s", 40],
  ])("an element that a line shows again as soon as its %s is seen and its words are painted turns round from the look on screen (#4950)", async (_, clause, busy) => {
    const source = `${PEOPLE}
replace layout main {
  guest { image }
  content.told #kind=action #clear { text }
}

${card("guest")}
${scene(`[[show guest mia@happy]]
<speed=0>One.
[[hide guest ${clause}]]
<speed=0>Two.
[[show guest]]
<speed=0>Three.`)}`;
    await inPage(source, async (page) => {
      const { shots, turns, told } = await quickly(page, ".guest", { timed: true, over: true, below: 0.999, busy });
      const own = shots.map(({ at, seen }) => ({ ...seen[0]!, at }));
      expect(own[turns[1]! - 1]!.shown, told).toBeGreaterThan(0.75);
      const at = own.findIndex(({ shown }, i) => i >= turns[1]! && shown > own[i - 1]!.shown);
      expect(at, told).toBeGreaterThan(0);
      own.slice(turns[1]!).forEach((is, i) => {
        const was = own[turns[1]! + i - 1]!;
        const passed = is.at - was.at + FRAME_MS;
        expect(was.shown - is.shown, told).toBeLessThan(turns[1]! + i < at ? passed / HIDE_MS + 0.01 : 0.001);
        expect(is.shown - was.shown, told).toBeLessThan(passed / ARRIVE_MS + 0.01);
      });
      expect(own.at(-1)!.shown, told).toBe(1);
      expect(own.at(-1)!.presence, told).toBeNull();
    });
  }, 60_000);

  test.each([
    ["`[[hide]]`", ""],
    ["`[[hide]]` with `over`", "over 0.6s"],
  ])("an element that another line shows after its words, in the frame of its %s, keeps its look (I-5178)", async (_, clause) => {
    const source = page(`[[show guest mia@happy]]
<speed=0>One.
[[hide guest ${clause}]]
<speed=0>Two.
<speed=0>Three. [[show guest]]`);
    let sent: unknown;
    await inPage(source, async (page) => void ({ sent } = await call<{ sent: unknown }>(page, "overtaken", ".guest")));
    await inPage(source, async (page) => {
      const { shots, met, missed } = await call<{ shots: Shot[]; met: number; missed?: string }>(page, "overtaken", ".guest", sent);
      const own = shots.map(({ seen }) => seen[0]!.shown);
      const told = `${met}: ${own.map((shown) => shown.toFixed(3)).join(" ")}`;
      expect(missed, told).toBeUndefined();
      expect(Math.min(...own.slice(met)), told).toBeLessThan(1);
      expect(Math.min(...own.slice(met)), told).toBeGreaterThan(1 - (2 * FRAME_MS) / HIDE_MS - 0.01);
      expect(own.at(-1)!, told).toBe(1);
    });
  }, 60_000);

  const page = (lines: string, look = FADE) => `${PEOPLE}
replace layout main {
  guest { image }
  content.told #kind=action #clear { text }
}

${card("guest", look)}
${scene(lines)}`;
  const film = async (source: string) => {
    let filmed!: { own: (Shown & { at: number })[]; click: number; told: string };
    await inPage(source, async (page) => {
      const { shots, turns, told } = await quickly(page, ".guest", { timed: true });
      filmed = { own: shots.map(({ at, seen }) => ({ ...seen[0]!, at })), click: turns.at(-1)!, told };
    });
    return filmed;
  };
  const fadesAtItsPace = (own: readonly (Shown & { at: number })[], from: number, told: string) => {
    own.slice(from).forEach((is, i) => {
      const was = own[from + i - 1]!;
      expect(was.shown - is.shown, told).toBeLessThan((is.at - was.at) / LEAVE_MS + 0.05);
    });
  };

  describe("a plain hide of an element that a hide with a clause still fades (#4990)", () => {
    const QUICK = 300;
    const fades = (ms: number) => FADE.replace(`${LEAVE_MS}ms`, `${ms}ms`);

    test.each([
      ["`over`", "[[hide guest over 0.6s]]\n<speed=0>Two.", "[[hide guest]]", LEAVE_MS],
      ["`after` and `over`", "[[hide guest after 0.1s over 0.6s]]\n<speed=0>Two.", "[[hide guest]]", LEAVE_MS],
      ["`over`, whose line also gives it another picture", "[[hide guest over 0.6s]]\n<speed=0>Two.", "[[show guest mia@angry]]\n[[hide guest]]", LEAVE_MS],
      ["`over`, longer than the fade of its style", "[[hide guest over 4s]]\n<speed=0>Two.", "[[hide guest]]", QUICK],
      ["`over`, with a later show between the two", "[[hide guest over 0.6s]]\n<speed=0>Two. >>\n[[show guest mia@angry after 0.8s]] <speed=0>Three.", "[[hide guest]]", LEAVE_MS],
      ["`over`, longer than the fade of its style, with a later show between the two", "[[hide guest over 4s]]\n<speed=0>Two. >>\n[[show guest mia@angry after 5s]] <speed=0>Three.", "[[hide guest]]", QUICK],
    ])("plays the `@hide` of its style from the look it has, after %s", async (_, hide, again, ms) => {
      const { own, click, told } = await film(page(`[[show guest mia@happy]]\n<speed=0>One.\n${hide}\n${again}\n<speed=0>Four.`, fades(ms)));
      const gone = own.findIndex(({ shown }, i) => i >= click && shown === 0);
      const from = own[click - 1]!;
      expect(from.shown, told).toBeGreaterThan(0.4);
      expect(gone, told).toBeGreaterThan(click);
      expect(own[gone]!.at - from.at, told).toBeGreaterThan(ms - FRAME_MS);
      expect(own[gone]!.at - from.at, told).toBeLessThan(ms + 150);
      own.slice(click, gone + 1).forEach((is, i) => {
        const was = own[click + i - 1]!;
        expect(is.shown, told).toBeLessThanOrEqual(was.shown + 0.001);
        expect(was.shown - is.shown, told).toBeLessThan((is.at - was.at) / ms + 0.05);
      });
      expect(new Set(own.slice(click, gone).map(({ picture }) => picture)), told).toEqual(new Set(["happy"]));
      expect(own.slice(gone).every(({ shown }) => shown === 0), told).toBe(true);
    }, 60_000);

    test.each([
      ["its style has no `@hide`", "[[hide guest over 4s]]\n<speed=0>Two.", arrives("opacity = 0")],
      ["its style has no `@hide` and a later show stands between the two", "[[hide guest over 4s]]\n<speed=0>Two. >>\n[[show guest mia@angry after 5s]] <speed=0>Three.", arrives("opacity = 0")],
      ["the `@hide` of its style does not change its opacity", "[[hide guest over 4s]]\n<speed=0>Two.", `${arrives("opacity = 0")}\n  (@hide) { left = "20px" }`],
    ])("ends the running fade at once where %s", async (_, hide, look) => {
      const { own, click, told } = await film(page(`[[show guest mia@happy]]\n<speed=0>One.\n${hide}\n[[hide guest]]\n<speed=0>Four.`, look));
      const gone = own.findIndex(({ shown }, i) => i >= click && shown === 0);
      expect(own[click - 1]!.shown, told).toBeGreaterThan(0.4);
      expect(gone, told).toBeGreaterThan(0);
      expect(own[gone]!.at - own[click - 1]!.at, told).toBeLessThan(150);
      own.slice(click, gone).forEach((is, i) => expect(is.shown, told).toBeLessThanOrEqual(own[click + i - 1]!.shown + 0.001));
      expect(own.slice(gone).every(({ shown }) => shown === 0), told).toBe(true);
    }, 60_000);

    test.each([
      ["the picture it had", "[[hide guest]]", "happy"],
      ["the picture the line of the plain hide gave it", "[[show guest mia@angry]]\n[[hide guest]]", "angry"],
    ])("turns round when a line shows it during the fade of its style, with %s", async (_, again, picture) => {
      const { own, click, told } = await film(page(`[[show guest mia@happy]]\n<speed=0>One.\n[[hide guest over 4s]]\n<speed=0>Two. >>\n${again}\n<speed=0>Three.\n[[show guest]]\n<speed=0>Four.`));
      const start = own.findIndex((is, i) => i >= click && is.shown > own[i - 1]!.shown);
      expect(start, told).toBeGreaterThan(0);
      expect(own[start - 1]!.shown, told).toBeGreaterThan(0.05);
      fadesAtItsPace(own, click, told);
      expect(own.at(-1), told).toMatchObject({ shown: 1, picture, presence: null });
    }, 60_000);

    test("is gone at once when a click completes the line of the plain hide", async () => {
      const { own, click, told } = await film(page(`[[show guest mia@happy]]\n<speed=0>One.\n[[hide guest over 4s]]\n<speed=0>Two. >>\n[[hide guest]]\nThrough the window, which is a long way down, so mind the ivy as you go.`));
      expect(own[click - 1]!.shown, told).toBeGreaterThan(0.05);
      expect(own.slice(click + 3).every(({ shown }) => shown === 0), told).toBe(true);
    }, 60_000);
  });

  describe("a show later in its line leaves a hide that is still fading alone until it starts (#4960)", () => {
    const LATER_MS = 100;
    const LONG_MS = 800;
    const arrivesWhole = (own: readonly (Shown & { at: number })[], start: number, picture: string, told: string) => {
      const old = own[start - 1]!;
      own.slice(start).forEach((is, i) => {
        const arrived = ((is.at - old.at) / ARRIVE_MS) * (1 - old.shown);
        expect(is.picture, told).toBe(picture);
        expect(is.shown, told).toBeGreaterThanOrEqual(own[start + i - 1]!.shown - 0.001);
        expect(is.shown, told).toBeLessThan(old.shown + arrived + 0.05);
      });
      expect(own.at(-1)!.shown, told).toBe(1);
      expect(own.at(-1)!.presence, told).toBeNull();
    };

    test.each([
      ["`[[hide]]`", "[[hide guest]]", "[[show guest mia@angry after 0.1s]]\n<speed=0>Three.", "happy", "angry"],
      ["`[[hide]]`, by a show after its words", "[[hide guest]]", "<speed=0>Three. [[show guest mia@angry after 0.1s]]", "happy", "angry"],
      ["`[[hide]]`, by a show that names no picture", "[[hide guest]]", "[[show guest after 0.1s]]\n<speed=0>Three.", "happy", "happy"],
      ["`[[hide]]`, by a show of the picture the line of its hide gave it", "[[show guest mia@angry]]\n[[hide guest]]", "[[show guest after 0.1s]]\n<speed=0>Three.", undefined, "angry"],
      ["`[[hide]]`, by a picture that fades in", "[[hide guest]]", "[[show guest mia@angry after 0.1s over 0.2s]]\n<speed=0>Three.", "happy", "angry"],
      ["`[[hide]]` with `over`", "[[hide guest over 0.6s]]", "[[show guest mia@angry after 0.1s]]\n<speed=0>Three.", "happy", "angry"],
    ])("when it starts during the fade of a %s, the element turns round from the look it has", async (_, hide, show, hidden, shown) => {
      const { own, click, told } = await film(page(`[[show guest mia@happy]]\n<speed=0>One.\n${hide}\n<speed=0>Two.\n${show}`));
      fadesAtItsPace(own, click, told);
      const start = own.findIndex((is, i) => i >= click && is.shown > own[i - 1]!.shown);
      expect(start, told).toBeGreaterThan(click);
      expect(own[start]!.at - own[click - 1]!.at, told).toBeGreaterThan(LATER_MS - FRAME_MS);
      expect(own[start - 1]!.shown, told).toBeGreaterThan(0.05);
      if (hidden) {
        expect(new Set(own.slice(click, start - 1).map(({ picture }) => picture)), told).toEqual(new Set([hidden]));
      }
      arrivesWhole(own, start, shown, told);
    }, 60_000);

    test.each([
      ["`[[hide]]`", "[[hide guest]]"],
      ["`[[hide]]` with `over`", "[[hide guest over 0.6s]]"],
    ])("when the fade of a %s ends first, the element stays unseen until the show, which plays from its `@initial`", async (_, hide) => {
      const { own, click, told } = await film(page(`[[show guest mia@happy]]\n<speed=0>One.\n${hide}\n<speed=0>Two.\n[[show guest mia@angry after 0.8s]]\n<speed=0>Three.`));
      fadesAtItsPace(own, click, told);
      const gone = own.findIndex(({ shown }, i) => i >= click && shown === 0);
      const start = own.findIndex(({ shown }, i) => i > gone && shown > 0);
      expect(gone, told).toBeGreaterThan(click);
      expect(start - gone, told).toBeGreaterThan(5);
      expect(own[start]!.at - own[click - 1]!.at, told).toBeGreaterThan(LONG_MS - FRAME_MS);
      expect(own.slice(gone, start).every(({ shown }) => shown === 0), told).toBe(true);
      arrivesWhole(own, start, "angry", told);
    }, 60_000);

    test.each([
      ["hides it", "[[hide guest]]", 0],
      ["shows it", "[[show guest sam@calm]]", 1],
    ])("a next line that %s before the show has started takes the show back", async (_, change, end) => {
      const { own, click, told } = await film(page(`[[show guest mia@happy]]\n<speed=0>One.\n[[hide guest]]\n<speed=0>Two.\n[[show guest mia@angry after 0.8s]] <speed=0>Three. >>\n${change}\n<speed=0>Four.`));
      fadesAtItsPace(own, click, told);
      expect(own.slice(click).filter(({ shown, picture }) => shown > 0 && picture === "angry"), told).toEqual([]);
      expect(own.at(-1)!.shown, told).toBe(end);
    }, 60_000);
  });

  test("what is still leaving inside an element that a line shows again keeps its own pace (#4947)", async () => {
    const slow = 1500;
    const lines = `[[show guest mia@happy]]
<speed=0>One.
& items = {2}
<speed=0>Two.
[[hide guest]]
<speed=0>Three.
[[show guest]]
<speed=0>Four.`;
    const source = `store items = {1, 2}

${PEOPLE}
replace layout main {
  guest {
    image
    for n in items do
      dot { text "{n}" }
    end
  }
  content.told #kind=action #clear { text }
}

${card("guest")}
override style.main {
  (>> dot) {
    opacity = 1
    transition = "opacity ${ARRIVE_MS}ms linear"
    (@hide) { opacity = 0, transition_duration = "${slow}ms" }
  }
}

${scene(lines)}`;
    await inPage(source, async (page) => {
      const { shots, told } = await quickly(page, ":is(.guest, .dot)", { clicks: 3, below: 0.8, properties: ["opacity"] });
      const dots = (name: string) =>
        shots.flatMap(({ at, seen }) =>
          seen.filter((each) => each.id.includes("dot") && each.name === name).map(({ look, leaving }) => ({ at, opacity: Number(look["opacity"]), leaving })),
        );
      const goes = dots("1").filter(({ leaving, opacity }) => leaving && opacity < 1);
      expect(goes.length, told).toBeGreaterThan(10);
      for (const { at, opacity } of goes) {
        expect(Math.abs(goes[0]!.opacity - opacity - (at - goes[0]!.at) / slow), told).toBeLessThan(0.04);
      }
      expect(goes.at(-1)!.opacity, told).toBeLessThan(0.05);
      const stays = dots("2").map(({ opacity }) => opacity);
      const turned = stays.slice(stays.indexOf(Math.min(...stays)));
      expect(turned[0], told).toBeLessThan(1);
      expect(turned[0], told).toBeGreaterThan(0.8);
      expect(turned, told).toEqual(turned.toSorted((a, b) => a - b));
      expect(shots.at(-1)!.seen.map(({ shown }) => shown), told).toEqual([1, 1]);
    });
  }, 60_000);

  test("on a page that is busy as the line starts, no frame shows both or neither", async () => {
    await inPage(stage({}), async (page) => {
      const { shots, told } = await quickly(page, ".actor", { busy: 120 });
      turnsRound(shots, "mia", told);
    });
  }, 60_000);

  test("every property that was moving goes on from where it was: a translate in percent, a size, a colour and one that only the arrival moves", async () => {
    const look = `opacity = 1
  translate = "0% 0%"
  scale = 1
  transition = "all ${ARRIVE_MS}ms linear"
  (@initial) { opacity = 0, translate = "-100% 0%", width = "20px", scale = "0.5" }
  (@hide) { opacity = 0, translate = "100% 0%", width = "240px", background = "rgb(200, 0, 0)", transition_duration = "${LEAVE_MS}ms" }`;
    await inPage(stage({ look }), async (page) => {
      const properties = ["translate", "background-color", "scale"];
      const { shots, told } = await quickly(page, ".actor", { properties });
      const { old, back } = turnsRound(shots, "mia", told);
      const own = of(shots, "mia").flat();
      const from = own.indexOf(back);
      const passed = (shots.find(({ seen }) => seen.includes(back))!.at - shots.find(({ seen }) => seen.includes(old))!.at) / ARRIVE_MS;
      const read = {
        translate: ({ look }: Shown) => Number.parseFloat(look["translate"]!) || 0,
        width: ({ width }: Shown) => width,
        red: ({ look }: Shown) => Number(/rgb\((\d+)/.exec(look["background-color"]!)![1]),
        scale: ({ look }: Shown) => Number(look["scale"]),
      };
      for (const [name, value] of Object.entries(read)) {
        const settled = value(own.at(-1)!);
        const span = Math.abs(value(old) - settled);
        expect(Math.abs(value(back) - value(old)), `${name}\n${told}`).toBeLessThan(span * passed + Math.max(0.02, span * 0.05));
        const rest = own.slice(from).map(value);
        rest.slice(1).forEach((each, i) => {
          expect(Math.abs(each - settled), `${name}\n${told}`).toBeLessThanOrEqual(Math.abs(rest[i]! - settled) + 0.6);
        });
      }
      expect(read.translate(old), told).toBeGreaterThan(5);
      expect(own.at(-1)!.width, told).toBe(own[0]!.width);
    });
  }, 60_000);

  test.each([
    ["at rest", false],
    ["half arrived", true],
  ])("one that is held in its place, out of the flow, as it leaves %s goes on from its own look", async (_, half) => {
    const turn = (on: boolean, words: string) => `& on = ${on}\n<speed=0>${words}.`;
    const lines = ["<speed=0>One.", ...(half ? [turn(true, "Two")] : []), turn(false, "Three"), turn(true, "Four")].join("\n");
    const source = `store on = ${!half}

replace layout main {
  hall {
    if on then
      badge { text "Badge" }
    end
  }
  content #kind=action #clear { text }
}

override style.main {
  (>> hall) {
    display = "block"
    width = "400px"
    padding = "40px 0 0 100px"
  }
}

override style.badge {
  position = "relative"
  opacity = 1
  left = "0px"
  margin_left = "24px"
  padding = "10px"
  width = "120px"
  height = "60px"
  transition = "all ${ARRIVE_MS}ms linear"
  (@initial) { opacity = 0, left = "-20px", margin_left = "0px", padding = "2px", width = "40px" }
  (@hide) { opacity = 0, transition_duration = "${LEAVE_MS}ms" }
}

${scene(lines)}`;
    await inPage(source, async (page) => {
      const { shots, told } = await quickly(page, ".badge", { properties: ["position", "left", "margin-left", "padding-left", "width"], half, below: half ? 0.3 : 0.7 });
      const own = of(shots, "Badge").flat();
      const end = own.at(-1)!;
      const back = own.findIndex(({ id }) => id === end.id);
      const [was, is] = [own[back - 1]!, own[back]!];
      expect(was.leaving, told).toBe(true);
      expect(was.look["position"], told).toBe("absolute");
      const at = (each: Shown) => shots.find(({ seen }) => seen.includes(each))!.at;
      const passed = (at(is) - at(was)) / ARRIVE_MS;
      expect(is.shown, told).toBeGreaterThan(was.shown - 0.1);
      expect(Math.abs(is.left - was.left), told).toBeLessThan(44 * passed + 1);
      expect(Math.abs(is.width - was.width), told).toBeLessThan(96 * passed + 1);
      expect(end.left - was.left > 3, told).toBe(half);
      for (const { left, width } of own.slice(back)) {
        expect(left, told).toBeLessThan(end.left + 0.6);
        expect(width, told).toBeLessThan(end.width + 0.6);
      }
      if (!half) {
        expect(is.look, told).toEqual(end.look);
      }
      expect(end.shown, told).toBe(1);
    });
  }, 60_000);

  test("what is inside goes on from its counterpart, and what has none arrives from its own start", async () => {
    const inside = `hat { text "hat" }
      if extra then
        ribbon { text "ribbon" }
      end
      hat { text "second" }`;
    const fades = (name: string, start: number) => `override style.stage {
  (>> ${name}) {
    opacity = 1
    transition = "opacity ${ARRIVE_MS}ms linear"
    (@initial) { opacity = ${start} }
    (@hide) { opacity = 0, transition_duration = "${LEAVE_MS}ms" }
  }
}
`;
    const source = stage({
      inside,
      look: `transition = "translate ${LEAVE_MS}ms linear"\n  (@initial) { translate = "10px 0" }\n  (@hide) { translate = "10px 0" }`,
      extra: `store extra = false\n${fades("hat", 0)}${fades("ribbon", 0)}`,
      lines: `mia: [[show portrait mia@happy]] <speed=0>One.
sam: [[show portrait sam@calm]] <speed=0>Two.
& extra = true
mia: [[show portrait mia@happy]] <speed=0>Three.`,
    }).replace("      if extra", "      portrait #clear { image }\n      if extra");
    await inPage(source, async (page) => {
      const { shots, told } = await quickly(page, ".actor > :is(.hat, .ribbon)", { below: 0.6 });
      const mia = of(shots, "mia");
      const first = new Set(mia[0]!.map(({ id }) => id));
      expect(first.size, told).toBe(2);
      const at = mia.findIndex((seen) => seen.some(({ id }) => !first.has(id)));
      expect(at, told).toBeGreaterThan(0);
      expect(mia.every((seen) => seen.length <= 3), told).toBe(true);
      expect(mia[at]!, told).toHaveLength(3);
      const [hat, ribbon, second] = mia[at]!;
      const [oldHat, oldSecond] = mia[at - 1]!;
      const passed = (shots[at]!.at - shots[at - 1]!.at) / ARRIVE_MS + 0.02;
      expect(Math.abs(hat!.shown - oldHat!.shown), told).toBeLessThan(passed);
      expect(Math.abs(second!.shown - oldSecond!.shown), told).toBeLessThan(passed);
      expect(ribbon!.shown, told).toBeLessThan(passed);
      expect(mia.at(-1)!.map(({ shown }) => shown), told).toEqual([1, 1, 1]);
    });
  }, 60_000);

  test("one that comes back with an animation plays it from its start, and the old one goes in that frame", async () => {
    const lines = "<speed=0>One.\n[[close menu]]\n<speed=0>Two.\n[[open menu using fade over 0.4s]]\n<speed=0>Three.";
    await inPage(`${MENU}\n${menuCard()}\n${scene(lines)}`, async (page) => {
      const { shots, told } = await quickly(page, ".menu");
      const own = of(shots, "Menu");
      expect(own.every((seen) => seen.length === 1), told).toBe(true);
      const at = own.findIndex(([seen]) => seen!.id !== own[0]![0]!.id);
      expect(own[at]![0]!.shown, told).toBeLessThan((shots[at]!.at - shots[at - 1]!.at) / 400 + 0.1);
      expect(own.at(-1)![0]!.shown, told).toBe(1);
    });
  }, 60_000);

  test("one that comes back with no motion is there at once, whole", async () => {
    const still = `opacity = 1\n  (@hide) { opacity = 0, transition = "opacity ${LEAVE_MS}ms linear" }`;
    await inPage(`${MENU}\n${menuCard(still)}\n${scene("<speed=0>One.\n[[close menu]]\n<speed=0>Two.\n[[open menu]]\n<speed=0>Three.")}`, async (page) => {
      const { shots, told } = await quickly(page, ".menu");
      const own = of(shots, "Menu");
      expect(own.every((seen) => seen.length === 1), told).toBe(true);
      const at = own.findIndex(([seen]) => seen!.id !== own[0]![0]!.id);
      expect(own.slice(at).every(([seen]) => seen!.shown === 1), told).toBe(true);
    });
  }, 60_000);

  test("a click during the return finishes it", async () => {
    const lines = `mia: [[show portrait mia@happy]] <speed=0>Follow me.
sam: [[show portrait sam@calm]] <speed=0>Where to?
mia: [[show portrait mia@angry]] Through the window, which is a long way down, so mind the ivy as you go.`;
    await inPage(stage({ lines, look: FADE.replace(`${ARRIVE_MS}ms`, "3s") }), async (page) => {
      const { shots, turns, told } = await quickly(page, ".actor", { during: "mia" });
      const at = turns[2]!;
      const [mia] = shots[at - 1]!.seen.filter(({ name }) => name === "mia");
      expect(mia!.leaving, told).toBe(false);
      expect(mia!.shown, told).toBeLessThan(0.9);
      expect(shots[at + 3]!.seen.map(({ id, shown }) => [id, shown]), told).toEqual([[mia!.id, 1]]);
      expect(of(shots, "mia").every((seen) => seen.length < 2), told).toBe(true);
      const end = shots.at(-1)!;
      expect(end.seen.map(({ name, shown }) => [name, shown]), told).toEqual([["mia", 1]]);
    });
  }, 60_000);

  test.each([
    ["while both pulse the screen", "screenfade over 3s", " using screenfade over 2s"],
    ["whose old one had an effect of its own", "fade over 3s", ""],
  ])("a click on the line of a layout that came back, %s, leaves it whole and ends each effect once", async (_, leaves, returns) => {
    const lines = `<speed=0>One.
[[close menu using ${leaves}]]
[[open menu${returns}]] Through the window, which is a long way down, so mind the ivy as you go.`;
    await inPage(`${MENU}\n${scene(lines)}`, async (page) => {
      await call(page, "noteEndings");
      const { shots, turns, told } = await quickly(page, ".menu", { clicks: 1, during: "Menu", after: 200 });
      const own = of(shots, "Menu");
      expect(own.every((seen) => seen.length === 1), told).toBe(true);
      const [old, back] = [...new Set(own.flat().map(({ id }) => id))];
      const at = turns[1]!;
      const before = shots[at - 1]!;
      expect(before.playing.length > 0, told).toBe(returns !== "");
      for (const shot of shots.slice(at + 3)) {
        expect(shot.playing, told).toEqual([]);
        expect(shot.seen.map(({ id, shown }) => [id, shown]), told).toEqual([[back, 1]]);
      }
      const ended = await call<string[][]>(page, "ended");
      const all = ended.map((each) => each.join(", ")).join("\n");
      expect(ended.filter(([id]) => id === old), all).toEqual([]);
      for (const [id, ...calls] of ended) {
        expect(calls.filter((each) => each === "finish finished"), `${id}\n${all}`).toEqual([]);
      }
      if (returns) {
        const screen = before.playing.filter((id) => id.includes("screen"));
        expect(screen.length, told).toBeGreaterThan(1);
        expect(ended.filter(([id, ...calls]) => id!.includes("screen") && calls.includes("finish running")), all).toHaveLength(screen.length);
      }
    });
  }, 60_000);

  test("the page is not settled while its first line is finished and waits to be drawn (#4968)", async () => {
    const source = `${PEOPLE}
replace layout main {
  guest { image }
  content.told #kind=action #clear { text }
}

${card("guest")}
${scene("[[show guest mia@happy]]\n<speed=0>One.")}`;
    await inPage(source, async (page) => {
      await page.evaluate(() => {
        const start = window.setTimeout.bind(window) as (run: TimerHandler, ms?: number) => number;
        window.setTimeout = ((run: TimerHandler, ms = 0) => start(run, ms + 1000)) as typeof window.setTimeout;
      });
      await call(page, "boot", source, css, true);
      await call(page, "settled");
      const seen = await call<Shown[]>(page, "look", ".guest");
      expect(seen.map(({ picture, shown, presence }) => [picture, shown, presence])).toEqual([["happy", 1, null]]);
    });
  }, 60_000);

  test("a step back during the return and a preview show the settled cast", async () => {
    await inPage(stage({}), async (page) => {
      await quickly(page, ".actor");
      await call(page, "stepBack", ".actor", true);
      await call(page, "settled");
      const seen = await call<Shown[]>(page, "look", ".actor");
      expect(seen.map(({ name, shown, leaving }) => [name, shown, leaving])).toEqual([["sam", 1, false]]);
    });
    const source = stage({});
    await inPage(
      source,
      async (page) => {
        await call(page, "preview", source.split("\n").findIndex((line) => line.includes("Through the window")), ".actor");
        const seen = await call<Shown[]>(page, "look", ".actor");
        expect(seen.map(({ name, shown, picture }) => [name, shown, picture])).toEqual([["mia", 1, "angry"]]);
      },
      false,
    );
  }, 60_000);
});
