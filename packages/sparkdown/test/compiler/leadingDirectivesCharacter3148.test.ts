import { describe, expect, test } from "vitest";
import { createSparkdownParser } from "../../src/compiler/syntax/parser";
import { characterNames, cueCharacter } from "../../src/compiler/syntax/dialogue";
import { readCueNode } from "../../src/compiler/lower/display/cueSource";
import type { StoryCue } from "../../src/display/storyParts";
import { compileScript, MAIN_URI } from "../program/programHarness";
import { coded, isCoded, reportText } from "../reportText";
import { isUnresolved } from "../missingNames";

const DEFS = `define character.ada {
  name = "ADA"
  aliases = { "Ada Lovelace", "[Ada] Lovelace" }
}

define image.a {
  src = "https://example.com/a.png"
}
`;

const LEAD = "[[show illustration a]]";
const TWO = "[[show illustration a]] [[animate backdrop with shake]]";

function compileLine(line: string) {
  const source = `${DEFS}
scene start
  ${line}: Hello.
end
`;
  const { program } = compileScript(source);
  const lineIndex = source.split("\n").indexOf(`  ${line}: Hello.`);
  const messages = (program.diagnostics?.[MAIN_URI] ?? [])
    .map((d) => ({
      message: reportText(d),
      line: d.range.start.line,
    }))
    .filter((m) => m.line === lineIndex);
  const lineFrom = source.split("\n").slice(0, lineIndex).join("\n").length + 1;
  const lineTo = lineFrom + line.length + 2;
  const cue: Record<string, string> = {};
  let read: StoryCue | null = null;
  createSparkdownParser()
    .parse(source)
    .iterate({
      enter: (node) => {
        if (node.name === "InlineDialogue" && node.from === lineFrom) {
          read = readCueNode(node.node, { read: (from, to) => source.slice(from, to) });
        }
        if (node.from < lineFrom || node.to > lineTo) return undefined;
        if (node.name === "DialogueCharacterDirectives" || node.name === "DialogueCharacterName") {
          cue[node.name] = source.slice(node.from, node.to);
          return false;
        }
        return undefined;
      },
    });
  return { program, messages, cue, read: read as StoryCue | null };
}

const warnings = (messages: { message: string }[]) =>
  messages
    .map((m) => m.message)
    .filter((m) => isUnresolved(m, "character") || isCoded(m, "cue-variant"));

describe("a dialogue line that starts with directives keeps its character (#3148)", () => {
  test.each([
    [`${LEAD} ADA`, LEAD, "ADA"],
    [`${TWO} ADA`, TWO, "ADA"],
    [`${TWO} ADA [angry]`, TWO, "ADA"],
    [`${TWO} ADA (V.O.) [angry]`, TWO, "ADA"],
    [`${LEAD} Ada Lovelace`, LEAD, "Ada Lovelace"],
    [`${LEAD} [Ada] Lovelace`, LEAD, "[Ada] Lovelace"],
    [`${LEAD}ADA`, LEAD, "ADA"],
    [`((play music a)) ADA`, "((play music a))", "ADA"],
    [`${LEAD} ((play music a)) ADA [angry]`, `${LEAD} ((play music a))`, "ADA"],
    [`[[show illustration a:night]] ADA`, "[[show illustration a:night]]", "ADA"],
    [`[[show illustration a # note\\: later]] ADA`, "[[show illustration a # note\\: later]]", "ADA"],
    [`[[Draft ${LEAD} ADA`, `[[Draft ${LEAD}`, "ADA"],
  ])("`%s` reads its directives apart from the name and resolves ada with no warning", (line, directives, name) => {
    const { program, messages, cue, read } = compileLine(line);
    expect(cue).toEqual({ DialogueCharacterDirectives: directives, DialogueCharacterName: name });
    expect(warnings(messages)).toEqual([]);
    const context = (program as any).context;
    expect(cueCharacter(context, characterNames(context), read!)).toBe("ada");
  });

  test.each([
    [`${LEAD} as ada`],
    [`${LEAD} (O.S.)`],
    [`${LEAD}`],
  ])("`%s` keeps its directives with no name and no character warning", (line) => {
    const { messages, cue } = compileLine(line);
    expect(cue).toEqual({ DialogueCharacterDirectives: LEAD });
    expect(warnings(messages)).toEqual([]);
  });

  test.each([
    [`${TWO} BOB`, "BOB", { DialogueCharacterDirectives: TWO }],
    [`[show illustration a] ADA`, "[show illustration a] ADA", {}],
    [`[[show illustration a] ADA`, "[[show illustration a] ADA", {}],
    [`[[show illustration a # note: later]] ADA`, "[[show illustration a", {}],
    [`[[show illustration a # x\\]]] ADA`, "] ADA", { DialogueCharacterDirectives: "[[show illustration a # x\\]]" }],
  ])("`%s` is read as the name `%s` and warns about that name alone", (line, name, directives) => {
    const { messages, cue } = compileLine(line);
    expect(cue).toEqual({ ...directives, DialogueCharacterName: name });
    expect(warnings(messages)).toEqual([coded("unresolved-name", { type: "character", name })]);
  });

  test.each([
    [`((stop music # note: later)) ADA`],
    [`((stop music # wait) here)) ADA`],
    [`((RADIO as ada: Incoming. ((play music a)) Note`],
  ])("`%s` is no cue, since it opens with `((` and no sound it can read", (line) => {
    const { messages, cue } = compileLine(line);
    expect(cue).toEqual({});
    expect(warnings(messages)).toEqual([]);
  });

  test("`ADA [[show illustration a]]` carries the directive after the name as a run and resolves ada with no warning", () => {
    const { program, messages, cue, read } = compileLine(`ADA ${LEAD}`);
    expect(cue).toEqual({ DialogueCharacterName: `ADA ${LEAD}` });
    expect(warnings(messages)).toEqual([]);
    expect(read!.name.map((run) => run.kind)).toEqual(["text", "directive"]);
    const context = (program as any).context;
    expect(cueCharacter(context, characterNames(context), read!)).toBe("ada");
  });

  test("a directive in the body does not close an unclosed bracket in the cue", () => {
    const line = `RADIO[[ as ada: Incoming. ${LEAD}`;
    const source = `${DEFS}\nscene start\n  ${line}\nend\n`;
    const { program } = compileScript(source);
    const lineIndex = source.split("\n").indexOf(`  ${line}`);
    const onLine = (program.diagnostics?.[MAIN_URI] ?? [])
      .filter((d) => d.range.start.line === lineIndex)
      .map((d) => (reportText(d)));
    expect(onLine.filter((m) => m.startsWith(coded("invalid-syntax")) || isUnresolved(m, "character"))).toEqual([]);
    const cue: string[] = [];
    createSparkdownParser()
      .parse(source)
      .iterate({
        enter: (node) => {
          if (node.name === "DialogueCharacterName" || node.name === "DialogueCharacterSpeaker" || node.name === "DialogueCharacterDirectives") {
            cue.push(`${node.name} ${source.slice(node.from, node.to)}`);
            return false;
          }
          return undefined;
        },
      });
    expect(cue).toEqual(["DialogueCharacterName RADIO[[", "DialogueCharacterSpeaker ada"]);
  });

  test.each([
    [`[[RADIO as ada: Incoming. ${LEAD} Note`, {}, "[[RADIO"],
    [`[[RADIO as ada: Incoming. ]] Note`, {}, "[[RADIO"],
    [`${LEAD} [[RADIO as ada: Incoming. ${LEAD} Note`, { DialogueCharacterDirectives: LEAD }, "[[RADIO"],
    [`[[show illustration a:night]] [[RADIO as ada: Incoming. ${LEAD} Note`, { DialogueCharacterDirectives: "[[show illustration a:night]]" }, "[[RADIO"],
  ])("`%s: Hello.` keeps its first cue and leaves the body's directive to the body", (line, directives, name) => {
    const { messages, cue } = compileLine(line);
    expect(cue).toEqual({ ...directives, DialogueCharacterName: name });
    expect(warnings(messages)).toEqual([]);
  });

  test.each([
    [`[[show illustration a:night]] # note: later`],
    [`[[show illustration a:night]] # note:`],
    [`[[show illustration a:night]] ((stop music)) # note: later`],
    [`[[show illustration a:night]] ((stop music)) # note:`],
  ])("the directive-only line `%s` is not dialogue", (line) => {
    const source = `${DEFS}\nscene start\n  ${line}\nend\n`;
    const names: string[] = [];
    createSparkdownParser()
      .parse(source)
      .iterate({
        enter: (node) => {
          if (node.name === "InlineDialogue" || node.name === "BlockDialogue") names.push(node.name);
        },
      });
    expect(names).toEqual([]);
  });

  test("a block cue's directive ends at a colon followed by a tag, where the block's cue ends", () => {
    const source = `${DEFS}\nscene start\n  [[open hud # note:# later]] ADA:\n    Hello.\nend\n`;
    const cue: string[] = [];
    createSparkdownParser()
      .parse(source)
      .iterate({
        enter: (node) => {
          if (node.name === "DialogueCharacterName" || node.name === "DialogueCharacterDirectives") {
            cue.push(`${node.name} ${source.slice(node.from, node.to)}`);
            return false;
          }
          return undefined;
        },
      });
    expect(cue).toEqual(["DialogueCharacterName [[open hud"]);
  });

  test("a long line of directives with no speaker is rejected as dialogue in one pass", () => {
    const line = Array.from({ length: 40 }, (_, i) => `[[hide x${i}]] ((stop m${i}))`).join(" ");
    const source = `scene start\n  ${line}\nend\n`;
    const parser = createSparkdownParser();
    parser.parse("scene start\n  ADA: warm.\nend\n");
    const started = performance.now();
    const names: string[] = [];
    parser.parse(source).iterate({
      enter: (node) => {
        if (node.name === "InlineDialogue" || node.name === "BlockDialogue") names.push(node.name);
      },
    });
    expect(names).toEqual([]);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  test("an unclosed opener followed by backslashes is given up in one pass", () => {
    const cue = `[[Draft ${"\\".repeat(40)} ADA`;
    const parser = createSparkdownParser();
    parser.parse("scene start\n  ADA: warm.\nend\n");
    const started = performance.now();
    const source = `scene start\n  ${cue}: Hello.\nend\n`;
    const names: string[] = [];
    parser
      .parse(source)
      .iterate({
        enter: (node) => {
          if (node.name === "DialogueCharacterName") names.push(source.slice(node.from, node.to));
        },
      });
    expect(names).toEqual([cue]);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  test.each([
    [LEAD],
    [TWO],
    [`((play music a))`],
    [`${LEAD} ((play music a))`],
    [`[[show illustration a:night]]`],
    [`[[show illustration a # note\\: later]]`],
    [`[[Draft ${LEAD}`],
  ])("the leading directives `%s` read as the same directives do on their own line", (directives) => {
    const parser = createSparkdownParser();
    const tokens = (line: string) => {
      const source = `scene start\n  ${line}\nend\n`;
      const start = source.indexOf(directives);
      const end = start + directives.length;
      const found: string[] = [];
      parser.parse(source).iterate({
        enter: (node) => {
          if (node.from < start || node.to > end) return undefined;
          if (node.name.startsWith("DialogueCharacter") || /Line_c\d+$/.test(node.name)) return undefined;
          found.push(`${node.name} ${node.from - start}..${node.to - start}`);
          return undefined;
        },
      });
      return found;
    };
    const alone = tokens(directives);
    expect(alone.length).toBeGreaterThan(0);
    expect(tokens(`${directives} ADA: Hello.`)).toEqual(alone);
  });

  test.each([
    [LEAD, true, true],
    [`((play music a))`, true, true],
    [`[[show illustration a:night]]`, true, true],
    [`[[show illustration a # note\\: later]]`, true, true],
    [`[[Draft ${LEAD}`, true, true],
    [`[[show illustration a # note] later]]`, false, false],
    [`((stop music # wait) here))`, false, false],
    [`[[show illustration a\\]]`, true, true],
    [`[[show illustration a # note: later]]`, false, false],
  ])("`%s` is an asset line on its own: %s; leads the cue `ADA`: %s", (directive, alone, leads) => {
    const parser = createSparkdownParser();
    const roles = (line: string) => {
      const source = `scene start\n  ${line}\nend\n`;
      const start = source.indexOf(directive);
      const end = start + directive.length;
      const found = new Set<string>();
      parser.parse(source).iterate({
        enter: (node) => {
          if (node.from === start && node.to === end) found.add(node.name);
          if (node.from <= start && node.to >= end && /^(ImageLine|AudioLine|ImageAndAudioLine)$/.test(node.name)) {
            found.add("AssetLine");
          }
        },
      });
      return found;
    };
    expect(roles(directive).has("AssetLine")).toBe(alone);
    expect(roles(`${directive} ADA: Hello.`).has("DialogueCharacterDirectives")).toBe(leads);
  });
});
