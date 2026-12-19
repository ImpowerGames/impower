import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import ScreenplayParser from "../../../sparkdown-screenplay/src/classes/ScreenplayParser";
import ScreenplayTypesetter from "../../../sparkdown-screenplay/src/classes/ScreenplayTypesetter";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { coordinator, press, tick, typed } from "./harness/reactiveDrivers";

const HERE = dirname(fileURLToPath(import.meta.url));
const INTERPRETER_DIR = resolve(HERE, "../../src/game/modules/interpreter");

const BEACH_SCRIPT = `layout hud {
  location { text }
  day { text }
}

scene start
  -> Beach
end

scene Beach
  [[open hud]]
  (write location Beach)
  (write day Saturday)
  We're at the beach!
  (erase day)
end
`;

type Harness = ReturnType<typeof createHarness>;

const currentBeat = (h: Harness): Instructions | undefined =>
  coordinator(h)?._instructions;

const elementText = (h: Harness, name: string): string =>
  (h.game.module.ui.state.text?.[name] ?? [])
    .map((event) => event.text ?? "")
    .join("");

const wireText = (h: Harness, target: string): string[] =>
  h.messages
    .flatMap((m: any) =>
      m?.method === "ui/batch" && Array.isArray(m.params?.messages)
        ? m.params.messages
        : [m],
    )
    .filter((m: any) => m?.method === "ui/write-text" && m.params?.target === target)
    .map((m: any) =>
      (m.params.instructions ?? [])
        .map((event: any) => event.text ?? "")
        .join(""),
    );

async function play(source: string): Promise<Harness> {
  const h = createHarness(source, 0, { autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await flushMicrotasks(10);
  for (let i = 0; i < 20 && (!currentBeat(h)?.text || !coordinator(h)?._startedExecution); i += 1) {
    await tick(h, 0);
  }
  return h;
}

async function advance(h: Harness): Promise<void> {
  await typed(h);
  await press(h);
  for (let i = 0; i < 10 && !coordinator(h)?._startedExecution; i += 1) {
    await tick(h, 0);
  }
}

describe("text directives (write TARGET text) and (erase TARGET) (#3233)", () => {
  test("beach script writes location and day without clicks, replaces on second write, and erases day without a click", async () => {
    const source = `layout hud {
  location { text }
  day { text }
}

scene start
  -> Beach
end

scene Beach
  [[open hud]]
  (write location Beach)
  (write day Saturday)
  We're at the beach!
  (write location Pier)
  (erase day)
  Walking down the pier.
end
`;
    const h = await play(source);
    expect(elementText(h, "action")).toBe("We're at the beach!");
    expect(elementText(h, "location")).toBe("Beach");
    expect(elementText(h, "day")).toBe("Saturday");

    await advance(h);
    expect(elementText(h, "action")).toBe("Walking down the pier.");
    expect(elementText(h, "location")).toBe("Pier");
    expect(elementText(h, "day")).toBe("");
    expect(h.game.module.ui.state.text?.["day"]).toBeUndefined();
  });

  test("beach script trailing (erase day) runs at scene end without needing a click", async () => {
    const h = await play(BEACH_SCRIPT);
    expect(elementText(h, "action")).toBe("We're at the beach!");
    expect(elementText(h, "location")).toBe("Beach");
    expect(elementText(h, "day")).toBe("Saturday");

    await typed(h);
    await press(h);
    for (let i = 0; i < 6; i += 1) {
      await tick(h, 50);
    }
    expect(elementText(h, "location")).toBe("Beach");
    expect(elementText(h, "day")).toBe("");
    expect(h.game.module.ui.state.text?.["day"]).toBeUndefined();
  });

  test("mid-line write uses target typewriter timing and prefix/suffix, pauses outer line, and omits speaker voice and mouth", async () => {
    const source = `define character.MC {
  name = "MC"
  voice = "default"
}

define typewriter.location {
  letter_pause = 0.05
  prefix = "["
  suffix = "]"
}

define typewriter.dialogue {
  letter_pause = 0.02
}

layout hud {
  location { text }
}

scene start
  MC: Hello (write location Beach) world.
end
`;
    const h = createHarness(source, 0, { autoOpenAll: false });
    await h.ready;
    expect(h.errors).toEqual([]);
    h.jumpToFlow("start");
    const beat = h.nextBeat();
    expect(beat).toBeDefined();

    const dialogueEvents = beat?.text?.["dialogue"] ?? [];
    const writeEvents = beat?.writes?.["location"] ?? [];
    expect(dialogueEvents.map((e) => e.text ?? "").join("")).toBe("Hello world.");
    expect(writeEvents.map((e) => e.text ?? "").join("")).toBe("[Beach]");

    const writeStart = writeEvents[0]!.after ?? 0;
    const helloLast = Math.max(
      ...dialogueEvents
        .filter((e) => (e.after ?? 0) < writeStart)
        .map((e) => e.after ?? 0),
    );
    const writeLast = Math.max(...writeEvents.map((e) => e.after ?? 0));
    const worldStart = Math.min(
      ...dialogueEvents
        .filter((e) => (e.after ?? 0) > writeStart)
        .map((e) => e.after ?? 0),
    );
    expect(writeStart).toBeGreaterThan(helloLast);
    expect(writeLast - writeStart).toBeGreaterThanOrEqual(0.25);
    expect(worldStart).toBeGreaterThan(writeLast);

    const speechSpans = beat?.speech?.spans ?? [];
    expect(speechSpans.length).toBeGreaterThan(0);
    const speechDuringWrite = speechSpans.filter(
      ([start, end]) => end > writeStart + 1e-6 && start < worldStart - 1e-6,
    );
    expect(speechDuringWrite).toEqual([]);
    const beeps = beat?.speech?.beeps ?? [];
    expect(beeps.length).toBeGreaterThan(0);
    const beepsDuringWrite = beeps.filter(
      (at) => at >= writeStart - 1e-6 && at < worldStart - 1e-6,
    );
    expect(beepsDuringWrite).toEqual([]);
  });

  test("#clear drops written text on the next line that does not write to it; non-#clear keeps it", async () => {
    const source = `layout hud {
  sticky { text }
  transient #clear { text }
}

scene start
  [[open hud]]
  (write sticky Kept)
  (write transient GoneSoon)
  First line.
  Second line.
end
`;
    const h = await play(source);
    expect(elementText(h, "sticky")).toBe("Kept");
    expect(elementText(h, "transient")).toBe("GoneSoon");

    await advance(h);
    expect(elementText(h, "action")).toBe("Second line.");
    expect(elementText(h, "sticky")).toBe("Kept");
    expect(elementText(h, "transient")).toBe("");
  });

  test("write to closed layout does not open it and appears when the layout opens later", async () => {
    const source = `layout hud {
  location { text }
}

scene start
  (write location Beach)
  Still closed.
  [[open hud]]
  Now open.
end
`;
    const h = await play(source);
    expect(h.game.module.ui.findIds("location")).toEqual([]);
    expect(elementText(h, "location")).toBe("Beach");

    await advance(h);
    for (let i = 0; i < 10 && (!currentBeat(h)?.text || !coordinator(h)?._startedExecution); i += 1) {
      await tick(h, 0);
    }
    expect(h.game.module.ui.findIds("location").length).toBeGreaterThan(0);
    expect(elementText(h, "action")).toBe("Now open.");
    expect(elementText(h, "location")).toBe("Beach");
    expect(wireText(h, "location").at(-1)).toBe("Beach");
  });

  test("<!>(write location Beach) writes nothing", async () => {
    const source = `layout hud {
  location { text }
}

scene start
  [[open hud]]
  <!>(write location Beach)
  Hello.
end
`;
    const h = await play(source);
    expect(elementText(h, "action")).toBe("Hello.");
    expect(elementText(h, "location")).toBe("");
    expect(h.game.module.ui.state.text?.["location"]).toBeUndefined();
  });

  test("written text survives save/load, checkpoint restore, and step back", async () => {
    const source = `layout hud {
  location { text }
  day { text }
}

scene start
  [[open hud]]
  (write location Beach)
  (write day Saturday)
  First line.
  (write location Pier)
  (erase day)
  Second line.
end
`;
    const h = await play(source);
    expect(elementText(h, "location")).toBe("Beach");
    expect(elementText(h, "day")).toBe("Saturday");

    await typed(h);
    const saved = h.game.save();

    await advance(h);
    const checkpointAfterFirst = h.game.checkpoints.length - 1;
    expect(elementText(h, "action")).toBe("Second line.");
    expect(elementText(h, "location")).toBe("Pier");
    expect(elementText(h, "day")).toBe("");

    const back = await h.game.rollBack("beat");
    expect(back.moved).toBe(true);
    await flushMicrotasks(15);
    expect(elementText(h, "action")).toBe("First line.");
    expect(elementText(h, "location")).toBe("Beach");
    expect(elementText(h, "day")).toBe("Saturday");

    await advance(h);
    expect(elementText(h, "location")).toBe("Pier");
    expect(elementText(h, "day")).toBe("");

    expect(h.game.restoreCheckpoint(checkpointAfterFirst)).toBe(true);
    await flushMicrotasks(15);
    expect(elementText(h, "location")).toBe("Beach");
    expect(elementText(h, "day")).toBe("Saturday");

    const loaded = createHarness(source, 0, { autoOpenAll: false });
    await loaded.ready;
    loaded.game.context.system.previewing = undefined;
    expect(loaded.game.load(saved)).toBe(true);
    await flushMicrotasks(15);
    expect(elementText(loaded, "location")).toBe("Beach");
    expect(elementText(loaded, "day")).toBe("Saturday");
  });

  test("{value} holding (write location Beach) shows as text and writes nothing, and the interpreter never scans text for a single-paren directive", async () => {
    const source = `store literal = "(write location Beach)"

layout hud {
  location { text }
}

scene start
  [[open hud]]
  {literal}
end
`;
    const h = await play(source);
    expect(elementText(h, "action")).toBe("(write location Beach)");
    expect(elementText(h, "location")).toBe("");
    expect(h.game.module.ui.state.text?.["location"]).toBeUndefined();

    const parsed = h.game.module.interpreter.parse(
      [{ kind: "text", text: "(write location Beach) (erase location)" }],
      "action",
    );
    expect(parsed.writes).toBeUndefined();
    expect((parsed.text?.["action"] ?? []).map((e) => e.text ?? "").join("")).toBe(
      "(write location Beach) (erase location)",
    );

    const parserSrc = readFileSync(
      resolve(INTERPRETER_DIR, "parse/StoryLineParser.ts"),
      "utf8",
    );
    const moduleSrc = readFileSync(
      resolve(INTERPRETER_DIR, "classes/InterpreterModule.ts"),
      "utf8",
    );
    expect(parserSrc).not.toMatch(/\\\(\s*\(\?:write|erase\)|readDirective\(/);
    expect(moduleSrc).not.toMatch(/\\\(\s*\(\?:write|erase\)|readDirective\(/);
  });

  test("screenplay prints neither (write ...) nor (erase ...)", () => {
    const lines = new ScreenplayTypesetter()
      .compose(new ScreenplayParser().parse(BEACH_SCRIPT))
      .flatMap((span) => ("lines" in span ? span.lines : []));
    const printed = lines
      .map((line) => line.content.map((c) => c.text).join(""))
      .join("\n");
    expect(printed).toContain("We're at the beach!");
    expect(printed).not.toContain("write");
    expect(printed).not.toContain("erase");
    expect(printed).not.toContain("Saturday");
  });

  test("handles colons in write text, writes leading a dialogue cue, and keeps (erase TARGET extra) as literal text", async () => {
    const source = `store score = 42

define character.MC {
  name = "MC"
}

layout hud {
  banner { text }
}

scene start
  [[open hud]]
  (write banner Score: {score})
  (erase banner oops)
  (write banner Hello) MC: Hi!
  (write banner Block) MC:
    Block reply.
end
`;
    const h = await play(source);
    expect(elementText(h, "banner")).toBe("Score: 42");
    expect(elementText(h, "action")).toBe("(erase banner oops)");

    await advance(h);
    expect(elementText(h, "banner")).toBe("Hello");
    expect(elementText(h, "speakername")).toBe("MC");
    expect(elementText(h, "dialogue")).toBe("Hi!");

    await advance(h);
    expect(elementText(h, "banner")).toBe("Block");
    expect(elementText(h, "speakername")).toBe("MC");
    expect(elementText(h, "dialogue")).toBe("Block reply.");
  });
});
