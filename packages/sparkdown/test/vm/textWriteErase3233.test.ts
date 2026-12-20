import { describe, expect, test } from "vitest";
import type { StoryPart } from "../../src/display/storyParts";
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
        if (Array.isArray(text)) {
          rows.push(text);
        }
      }
    } else if (stop.kind === "ended") {
      break;
    }
  }
  return rows;
};

describe("text directive parts transport through the binary program and VM (#3233)", () => {
  test("carries text directive kind, control, target, place and body parts", () => {
    const source = script(
      "layout hud {",
      "  location { text }",
      "  day { text }",
      "}",
      "scene start",
      "  -> Beach",
      "end",
      "scene Beach",
      "  [[open hud]]",
      "  (write location Beach)",
      "  (write day Saturday)",
      "  We're at the beach!",
      "  (erase day)",
      "end",
    );
    const rows = allDisplayParts(source);
    const directives = rows
      .flat()
      .filter((part) => part.kind === "directive" && part.directive.kind === "text");
    expect(directives).toHaveLength(3);
    expect(directives[0]).toMatchObject({
      kind: "directive",
      directive: {
        kind: "text",
        control: "write",
        target: "location",
        text: [{ kind: "text", text: "Beach" }],
      },
    });
    expect(directives[1]).toMatchObject({
      kind: "directive",
      directive: {
        kind: "text",
        control: "write",
        target: "day",
        text: [{ kind: "text", text: "Saturday" }],
      },
    });
    expect(directives[2]).toMatchObject({
      kind: "directive",
      directive: {
        kind: "text",
        control: "erase",
        target: "day",
      },
    });
  });

  test("carries marks, <tags>, {values}, nested parentheses and mid-line placement", () => {
    const source = script(
      'store place = "Cove"',
      "layout hud {",
      "  location { text }",
      "}",
      "scene start",
      "  Before (write location *Sunny* <color=red>{place} (north)</color>) after.",
      "end",
    );
    const rows = allDisplayParts(source);
    expect(rows).toHaveLength(1);
    const line = rows[0]!;
    expect(line[0]).toEqual({ kind: "text", text: "Before " });
    expect(line[1]).toMatchObject({
      kind: "directive",
      directive: {
        kind: "text",
        control: "write",
        target: "location",
        text: [
          { kind: "tag", tag: { name: "b" } },
          { kind: "text", text: "Sunny" },
          { kind: "tag", tag: { name: "b", closes: true } },
          { kind: "text", text: " " },
          { kind: "tag", tag: { name: "color", argument: "red" } },
          { kind: "text", text: "Cove (north)" },
          { kind: "tag", tag: { name: "color", closes: true } },
        ],
      },
    });
    expect(line[2]).toEqual({ kind: "text", text: " after." });
  });

  test("compiles undeclared write targets as bare text directives and drops empty declared write", () => {
    const source = script(
      "layout hud {",
      "  location { text }",
      "}",
      "scene start",
      "  (write locaton Beach)",
      "  (write this down.)",
      "  (write location)",
      "end",
    );
    const rows = allDisplayParts(source);
    const directives = rows
      .flat()
      .filter((part) => part.kind === "directive" && part.directive.kind === "text");
    expect(directives).toMatchObject([
      {
        kind: "directive",
        directive: {
          kind: "text",
          control: "write",
          target: "parenthetical",
          inline: true,
          text: [{ kind: "text", text: "write locaton Beach" }],
        },
      },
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
    ]);
  });

  test("keeps a {value} holding (write ...) as plain text part, never a directive", () => {
    const source = script(
      'store note = "(write location Beach)"',
      "layout hud {",
      "  location { text }",
      "}",
      "scene start",
      "  {note}",
      "end",
    );
    const rows = allDisplayParts(source);
    expect(rows).toEqual([[{ kind: "text", text: "(write location Beach)" }]]);
  });

  test("incrementally re-lowers text directives when a layout element is added or removed", () => {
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
      script("layout hud {", "  day { text }", "}", "scene start", "  (write location Beach)", "end"),
    );
    expect(readDirectives(session.root)).toMatchObject([
      {
        kind: "directive",
        directive: {
          kind: "text",
          control: "write",
          target: "parenthetical",
          inline: true,
          text: [{ kind: "text", text: "write location Beach" }],
        },
      },
    ]);

    const added = session.edit("day { text }", "location { text }");
    expect(readDirectives(added)).toMatchObject([
      {
        kind: "directive",
        directive: {
          kind: "text",
          control: "write",
          target: "location",
          text: [{ kind: "text", text: "Beach" }],
        },
      },
    ]);

    const removed = session.edit("location { text }", "day { text }");
    expect(readDirectives(removed)).toMatchObject([
      {
        kind: "directive",
        directive: {
          kind: "text",
          control: "write",
          target: "parenthetical",
          inline: true,
          text: [{ kind: "text", text: "write location Beach" }],
        },
      },
    ]);
  });

  test("preserves inner formatting on undeclared cue directives and evaluates interpolations in cue-position writes", () => {
    const source = script(
      "store score = 42",
      "define character.mc {",
      '  name = "MC"',
      "}",
      "layout hud {",
      "  banner { text }",
      "}",
      "scene start",
      "  (write banner Score: *bold* {score}) MC: Hi!",
      "  (write locaton *Beach* {score}) MC: Still spaced!",
      "  (write locaton *Beach* *Sand*) MC: Both bold!",
      "end",
    );
    const { vm } = vmOf(source);
    vm.start({ kind: "flow", name: "start" });
    const cues: (readonly StoryPart[])[] = [];
    for (let guard = 0; guard < 10; guard += 1) {
      const stop = vm.run().stop;
      if (stop.kind === "beat") {
        for (const table of stop.beat.display) {
          const cue = (table as { cue?: { name?: readonly StoryPart[] } }).cue;
          if (Array.isArray(cue?.name)) cues.push(cue.name);
        }
      } else if (stop.kind === "ended") {
        break;
      }
    }
    expect(cues[0]).toMatchObject([
      {
        kind: "directive",
        directive: {
          kind: "text",
          control: "write",
          target: "banner",
          text: [
            { kind: "text", text: "Score: " },
            { kind: "tag", tag: { name: "b" } },
            { kind: "text", text: "bold" },
            { kind: "tag", tag: { name: "b", closes: true } },
            { kind: "text", text: " 42" },
          ],
        },
      },
      { kind: "text", text: "MC" },
    ]);
    expect(cues[1]).toMatchObject([
      {
        kind: "directive",
        directive: {
          kind: "text",
          control: "write",
          target: "parenthetical",
          inline: true,
          text: [
            { kind: "text", text: "write locaton " },
            { kind: "tag", tag: { name: "b" } },
            { kind: "text", text: "Beach" },
            { kind: "tag", tag: { name: "b", closes: true } },
            { kind: "text", text: " 42" },
          ],
        },
      },
      { kind: "text", text: " MC" },
    ]);
    expect(cues[2]).toMatchObject([
      {
        kind: "directive",
        directive: {
          kind: "text",
          control: "write",
          target: "parenthetical",
          inline: true,
          text: [
            { kind: "text", text: "write locaton " },
            { kind: "tag", tag: { name: "b" } },
            { kind: "text", text: "Beach" },
            { kind: "tag", tag: { name: "b", closes: true } },
            { kind: "text", text: " " },
            { kind: "tag", tag: { name: "b" } },
            { kind: "text", text: "Sand" },
            { kind: "tag", tag: { name: "b", closes: true } },
          ],
        },
      },
      { kind: "text", text: " MC" },
    ]);
  });
});
