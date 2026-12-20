import { describe, expect, test } from "vitest";
import { plainText, shownText, type StoryPart } from "../../src/display/storyParts";
import { ProgramStory } from "../../src/program/ProgramStory";
import { programSession } from "../program/programHarness";
import { script, vmOf } from "./storyVmHarness";

const allDisplayParts = (source: string): (readonly StoryPart[])[] => {
  const { vm } = vmOf(source);
  vm.start({ kind: "flow", name: "start" });
  const rows: (readonly StoryPart[])[] = [];
  for (let guard = 0; guard < 30; guard += 1) {
    const stop = vm.run().stop;
    if (stop.kind === "beat") {
      for (const table of stop.beat.display) {
        const text = (table as { text?: readonly StoryPart[] }).text;
        if (Array.isArray(text)) rows.push(text);
      }
    } else if (stop.kind === "ended") {
      break;
    }
  }
  return rows;
};

describe("bare (text) directive VM transport & incremental fallback re-lowering (#3234)", () => {
  test("compiles (write this down.) with no element named this to a bare inline directive", () => {
    const source = script("scene start", "  (write this down.)", "end");
    const rows = allDisplayParts(source);
    expect(rows).toMatchObject([
      [
        {
          kind: "directive",
          directive: {
            kind: "text",
            control: "write",
            target: "parenthetical",
            inline: true,
            text: [{ kind: "text", text: "write this down." }],
          },
        },
      ],
    ]);
  });

  test("compiles bare (text) as inline or element write based on fallback and layout declarations, including incremental edits", () => {
    const readDirectives = (root: ReturnType<typeof programSession>["root"]) => {
      const story = new ProgramStory(root);
      const parts: StoryPart[] = [];
      for (let guard = 0; guard < 10 && story.canContinue; guard += 1) {
        story.Continue();
        parts.push(...story.currentParts);
      }
      return parts.filter(
        (part) => part.kind === "directive" && part.directive.kind === "text",
      );
    };

    const session = programSession(
      script(
        "define config.interpreter {",
        '  fallbacks = { layer = "portrait", channel = "sound", text = "parenthetical" }',
        "}",
        "scene start",
        "  (sighs)",
        "end",
      ),
    );
    expect(readDirectives(session.root)).toMatchObject([
      {
        kind: "directive",
        directive: {
          kind: "text",
          control: "write",
          target: "parenthetical",
          inline: true,
          text: [{ kind: "text", text: "sighs" }],
        },
      },
    ]);

    const redirected = session.edit('text = "parenthetical"', 'text = "speakerparen"');
    const redirectedDirectives = readDirectives(redirected);
    expect(redirectedDirectives).toMatchObject([
      {
        kind: "directive",
        directive: {
          kind: "text",
          control: "write",
          target: "speakerparen",
          text: [{ kind: "text", text: "sighs" }],
        },
      },
    ]);
    expect((redirectedDirectives[0] as any)?.directive?.inline).toBeUndefined();

    const whitespaceOnly = session.edit("  (sighs)", "  (   )\n  Done.");
    expect(readDirectives(whitespaceOnly)).toEqual([]);
  });

  test("plainText and shownText include inline bare directives and omit element write/erase and whitespace-only directives", () => {
    const parts: StoryPart[] = [
      { kind: "text", text: "Hello " },
      {
        kind: "directive",
        directive: {
          kind: "text",
          control: "write",
          target: "parenthetical",
          assets: [],
          clauses: {},
          inline: true,
          text: [{ kind: "text", text: "softly" }],
        },
      },
      {
        kind: "directive",
        directive: {
          kind: "text",
          control: "write",
          target: "parenthetical",
          assets: [],
          clauses: {},
          inline: true,
          text: [{ kind: "text", text: "   " }],
        },
      },
      {
        kind: "directive",
        directive: {
          kind: "text",
          control: "write",
          target: "banner",
          assets: [],
          clauses: {},
          text: [{ kind: "text", text: "CHAPTER 1" }],
        },
      },
      {
        kind: "directive",
        directive: {
          kind: "text",
          control: "erase",
          target: "banner",
          assets: [],
          clauses: {},
        },
      },
      { kind: "text", text: "\\!" },
    ];
    expect(plainText(parts)).toBe("Hello (softly)\\!");
    expect(shownText(parts)).toBe("Hello (softly)!");
  });
});
