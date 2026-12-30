import { describe, expect, test } from "vitest";
import {
  createDOMHarness,
  flushMicrotasks,
  type DOMHarness,
} from "./domTestHarness";
import { setGlobal } from "@impower/sparkdown/test/vmReads";

const TARGETS = [
  "speakername",
  "speakerparen",
];

function ruleBody(css: string, selector: string): string | undefined {
  const start = css.indexOf(`spark-web-player #game ${selector} {\n`);
  if (start < 0) return undefined;
  const end = css.indexOf("\n}", start);
  return css.slice(css.indexOf("{", start) + 1, end);
}

function styleSelector(css: string, name: string): string {
  const body = ruleBody(css, `.${name}`);
  expect(body, `no rule for .${name}`).toBeDefined();
  const lines = body!.split("\n").filter((l) => l.trim());
  const topLevel = lines.filter((l) => /^ {2}\S/.test(l));
  expect(topLevel[0], body).toMatch(/^ {2}&\S.* \{$/);
  expect(
    topLevel.slice(1).filter((l) => l.trim() !== "}"),
    `.${name} states something outside its scoped block:\n${body}`,
  ).toEqual([]);
  return `.${name}${topLevel[0]!.trim().slice(1, -2)}`;
}

function stylesheet(h: DOMHarness): string {
  return [...h.overlay.querySelectorAll("style")]
    .map((s) => s.textContent ?? "")
    .join("\n");
}

async function play(source: string): Promise<{ h: DOMHarness; css: string }> {
  const h = createDOMHarness(source, 0, { reactive: true });
  await h.ready;
  h.jumpTo("start");
  let beat = h.nextBeat();
  while (beat) {
    await h.display(beat, true);
    await flushMicrotasks(10);
    beat = h.nextBeat();
  }
  return { h, css: stylesheet(h) };
}

describe("a builtin target's style", () => {
  test("reaches the builtin target and not an author's element with its class", async () => {
    const { h, css } = await play(`layout inventory {
  column.panel #child_gap=8 {
${TARGETS.map((t) => `    text.${t} "Inventory ${t}"`).join("\n")}
    row.speakername { text "Row" }
    text "Rope"
  }
}



scene start
  [[open inventory]]
  You rummage through your pack.
end
`);
    for (const target of TARGETS) {
      const selector = styleSelector(css, target);
      const builtin = [
        ...h.overlay.querySelectorAll<HTMLElement>(`.${target}`),
      ].filter((el) => el.className === target);
      expect(builtin, `builtin ${target}`).toHaveLength(1);
      expect(builtin[0]!.matches(selector), builtin[0]!.outerHTML).toBe(true);
      const authored = h.overlay.querySelector<HTMLElement>(
        `.panel > .text.${target}`,
      );
      expect(authored, h.overlay.innerHTML).not.toBeNull();
      expect(authored!.matches(selector), authored!.outerHTML).toBe(false);
    }
    const row = h.overlay.querySelector<HTMLElement>(".panel > .row.speakername");
    expect(row, h.overlay.innerHTML).not.toBeNull();
    expect(row!.matches(styleSelector(css, "speakername"))).toBe(false);
  });

  test.each(["backdrop", "portrait"])("the stage's %s look reaches the built-in picture element and not an author's elements with its class", async (target) => {
    const { h, css } = await play(`layout inventory {
  column.panel {
    text.${target} "Inventory"
  }
}

scene start
  [[open inventory]]
  You rummage through your pack.
end
`);
    const stage = ruleBody(css, ".stage");
    expect(stage).toBeDefined();
    const lines = stage!.split("\n").map((line) => line.trim());
    const at = lines.findIndex((line) => line.startsWith("&") && line.includes(`.${target}`) && line.endsWith("{"));
    expect(at, stage).toBeGreaterThanOrEqual(0);
    const selector = [lines[at]!, lines[at + 1]!].reduce((outer, line) => line.slice(0, -1).trim().replaceAll("&", outer), ".stage");
    const builtin = h.overlay.querySelector<HTMLElement>(`.stage > .${target}`);
    expect(builtin, h.overlay.innerHTML).not.toBeNull();
    expect(builtin!.matches(selector), selector).toBe(true);
    const authored = h.overlay.querySelector<HTMLElement>(`.panel > .text.${target}`);
    expect(authored, h.overlay.innerHTML).not.toBeNull();
    expect(authored!.matches(selector), selector).toBe(false);
  });

  test("reaches a container that is the target's slot in a layout that replaces `main`", async () => {
    const { h, css } = await play(`define character.HERO {
  name = "HERO"
}

layout main {
  column.panel {
    row.speakername { text "Inventory" }
    text.speakerparen "Rope"
  }
}



scene start
  HERO: Chapter One.
  You rummage through your pack.
end
`);
    const slot = h.overlay.querySelector<HTMLElement>(".panel > .row.speakername");
    expect(slot, h.overlay.innerHTML).not.toBeNull();
    expect(slot!.textContent).toContain("HERO");
    expect(slot!.matches(styleSelector(css, "speakername")), slot!.outerHTML).toBe(
      true,
    );
    const authored = h.overlay.querySelector<HTMLElement>(
      ".panel > .text.speakerparen",
    );
    expect(authored, h.overlay.innerHTML).not.toBeNull();
    expect(authored!.matches(styleSelector(css, "speakerparen"))).toBe(false);
  });

  test("reaches the story's choices and not an author's element with the choice class", async () => {
    const h = createDOMHarness(
      `layout inventory {
  column.panel {
    button.choice "Use"
    text "Rope"
  }
}



scene start
  [[open inventory]]
  Pick:
  choose
    + (a) Apple
      -> DONE
    + (b) Banana
      -> DONE
  end
end
`,
      0,
      { reactive: true },
    );
    await h.ready;
    h.jumpTo("start");
    await h.display(h.nextBeat()!, true);
    await flushMicrotasks(10);
    const selector = styleSelector(stylesheet(h), "choice");
    const shown = [0, 1].map((i) =>
      [...h.overlay.querySelectorAll<HTMLElement>(".choice")].find(
        (el) => el.className === `choice ${i}`,
      ),
    );
    for (const choice of shown) {
      expect(choice, h.overlay.innerHTML).toBeDefined();
      expect(choice!.matches(selector), choice!.outerHTML).toBe(true);
    }
    const authored = h.overlay.querySelector<HTMLElement>(".panel > .choice");
    expect(authored, h.overlay.innerHTML).not.toBeNull();
    expect(authored!.textContent).toContain("Use");
    expect(authored!.matches(selector), authored!.outerHTML).toBe(false);
  });

  test("reaches a slot through the target it is the slot of, not another class it carries", async () => {
    const { h, css } = await play(`define character.HERO {
  name = "HERO"
}

layout main {
  column.panel {
    speakername #clear { text }
    row.speakerparen.speakername #clear { text }
    row.speakerparen.control #clear { text }
    text "Rope"
  }
}



scene start
  HERO (from the slot): Hello.
end
`);
    const name = styleSelector(css, "speakername");
    const paren = styleSelector(css, "speakerparen");
    const named = [
      ...h.overlay.querySelectorAll<HTMLElement>(".panel > .speakername"),
    ].filter((el) => el.className === "speakername");
    expect(named, h.overlay.innerHTML).toHaveLength(1);
    expect(named[0]!.matches(name), named[0]!.outerHTML).toBe(true);
    const both = h.overlay.querySelector<HTMLElement>(
      ".panel > .row.speakerparen.speakername",
    );
    const control = h.overlay.querySelector<HTMLElement>(
      ".panel > .row.speakerparen.control",
    );
    expect(both, h.overlay.innerHTML).not.toBeNull();
    expect(control, h.overlay.innerHTML).not.toBeNull();
    expect(both!.textContent).toContain("from the slot");
    expect(both!.matches(paren), both!.outerHTML).toBe(true);
    expect(both!.matches(name), both!.outerHTML).toBe(false);
    expect(control!.matches(paren), control!.outerHTML).toBe(true);
  });

  test("leaves a slot while an element is named after the target, and returns to it after", async () => {
    const h = createDOMHarness(
      `store named = false

layout main {
  column.panel {
    row.speakername { text "Inventory" }
    if named then
      speakername { text "Named" }
    end
  }
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    await flushMicrotasks(10);
    const selector = styleSelector(stylesheet(h), "speakername");
    const slot = h.overlay.querySelector<HTMLElement>(".panel > .row.speakername");
    expect(slot, h.overlay.innerHTML).not.toBeNull();
    const named = () =>
      [...h.overlay.querySelectorAll<HTMLElement>(".speakername")].filter(
        (el) => el.className === "speakername",
      );
    const toggle = async (value: boolean) => {
      setGlobal(h.game.vm, "named", value);
      (h.game.module.ui as any).refreshLayouts();
      await flushMicrotasks(10);
    };
    expect(named()).toHaveLength(0);
    expect(slot!.matches(selector), slot!.outerHTML).toBe(true);
    await toggle(true);
    expect(named(), h.overlay.innerHTML).toHaveLength(1);
    expect(named()[0]!.matches(selector), named()[0]!.outerHTML).toBe(true);
    expect(slot!.matches(selector), slot!.outerHTML).toBe(false);
    await toggle(false);
    expect(named()).toHaveLength(0);
    expect(slot!.matches(selector), slot!.outerHTML).toBe(true);
  });
});
