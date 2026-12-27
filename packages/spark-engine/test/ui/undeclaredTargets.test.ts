import { describe, expect, test } from "vitest";
import { UndeclaredTargets } from "../../src/game/modules/ui/inspect/UndeclaredTargets";
import { compileUI } from "./harness/uiTestHarness";

const { sparkle } = compileUI(`screen frame {
  banner { text }
}

component card {
  summary { text }
}

layout hud {
  text.clock
  row {
    if true then
      score.big { text }
    end
  }
  card()
}

scene start
  hello
end
`).program;

function targetsOf() {
  const warned: string[] = [];
  const now = { sparkle };
  const targets = new UndeclaredTargets({ sparkle: () => now.sparkle, warn: (message) => void warned.push(message) });
  const write = (...names: string[]) => {
    names.forEach((name) => targets.warnOnce(name));
    return warned.splice(0);
  };
  return { write, now };
}

const warning = (name: string) => `No layout element is named \`${name}\`, so the line written to it draws nothing.`;

describe("a write to a target that no layout element is named after", () => {
  test("warns once for each name, whichever of its elements is written", () => {
    const { write } = targetsOf();
    expect(write("clock", "clock", "clock#2", "nowhere", "constructor", "constructor")).toEqual(["clock", "nowhere", "constructor"].map(warning));
    expect(write("nowhere#1")).toEqual([]);
  });

  test("is silent for an element of a layout, a branch, a screen or a component", () => {
    const { write } = targetsOf();
    expect(write("score", "score#1", "row", "banner", "summary", "dialogue")).toEqual([]);
  });

  test("is silent for a name that its element carries beside its tag", () => {
    const { write, now } = targetsOf();
    const named = { kind: "element", tag: "box", name: "gauge", classes: [], props: {}, events: [], children: [] };
    now.sparkle = { layouts: { hud: { body: [named] } } } as never;
    expect(write("gauge", "box", "dial")).toEqual([warning("dial")]);
  });

  test.each(["text", "image", "stroke", "mask"])("warns for %s, which holds content and names no element", (name) => {
    expect(targetsOf().write(name)).toEqual([warning(name)]);
  });

  test("is silent without a name or without layouts, and warns once there are some", () => {
    const { write, now } = targetsOf();
    now.sparkle = undefined as never;
    expect(write("", "#1", "nowhere")).toEqual([]);
    now.sparkle = {} as never;
    expect(write("nowhere")).toEqual([]);
    now.sparkle = sparkle;
    expect(write("", "#1")).toEqual([]);
    expect(write("nowhere")).toEqual([warning("nowhere")]);
  });
});
