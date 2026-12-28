import { describe, expect, test } from "vitest";
import grammar from "../../language/sparkdown.language-grammar.json";
import { compileScript, programSession } from "../program/programHarness";
import {
  COMMENTS,
  DIVISION_SCRIPTS,
  INLINE_SCRIPTS,
  KEYWORD_SCRIPTS,
  LINE_COMMENT,
  MARK_SCRIPTS,
} from "../runtime/commentAfterMarkScripts";
import { Editor, expectParity, openRegistry } from "./incrementalParity";
import { divergedFields, fieldSig } from "./programSignature";
import { compareEngines, formatDivergences, vscodeScopeStacksPerChar } from "./scopeEquality";

const URI = "inmemory:///comment.sd";

const COMMENT_SCOPE = /^comment\./;

const expectCommentColour = async (source: string, comment: string) => {
  expect(formatDivergences(source, await compareEngines(source)), source).toBe(formatDivergences(source, []));
  const scopes = await vscodeScopeStacksPerChar(source);
  const from = source.indexOf(comment) + comment.search(/\S/);
  const uncoloured = [...comment.trim()].filter(
    (char, i) => /\S/.test(char) && !scopes[from + i]!.some((scope) => COMMENT_SCOPE.test(scope)),
  );
  expect(uncoloured, source).toEqual([]);
};

describe("a comment after a mark or a keyword has the colour of a comment in both engines", () => {
  for (const { name, written } of MARK_SCRIPTS) {
    test(name, async () => {
      for (const comment of COMMENTS) await expectCommentColour(written(comment), comment);
    });
  }

  for (const { name, written } of [...KEYWORD_SCRIPTS, ...DIVISION_SCRIPTS]) {
    test(name, async () => {
      await expectCommentColour(written(LINE_COMMENT), LINE_COMMENT);
    });
  }

  test("before the text of an inline mark", async () => {
    for (const { written } of INLINE_SCRIPTS) await expectCommentColour(written(" /* note */"), " /* note */");
  });
});

describe("a comment typed after a mark or a keyword reads the same as in a new compile", () => {
  test.each([...MARK_SCRIPTS, ...KEYWORD_SCRIPTS])("$name", ({ written }) => {
    const plain = written("");
    const at = written("\0").indexOf("\0");
    const editor = new Editor(openRegistry(URI, plain), URI, plain);
    const session = programSession(plain);
    const edit = (from: number, to: number, insert: string) => {
      editor.replace(from, to, insert);
      session.replace(from, to, insert);
      expectParity(editor.registry, URI, editor.text, editor.text);
      const fresh = compileScript(editor.text).program;
      expect(divergedFields(fieldSig(fresh), fieldSig(session.program)), editor.text).toEqual([]);
    };
    let end = at;
    for (const typed of [" /", "/", " note"]) {
      edit(end, end, typed);
      end += typed.length;
    }
    edit(at, end, "");
  });
});

describe("a head with many comments that does not open a block", () => {
  const rules = Object.entries(grammar.repository as Record<string, { begin?: string }>).filter(([name]) =>
    /^(?:MidLine)?Block(?:Title|Heading|Transitional|Write|Dialogue|Action)$/.test(name),
  );
  const MARKS: Record<string, string> = {
    Title: "^:",
    Heading: "$:",
    Transitional: "%:",
    Write: "@name:",
    Dialogue: "GUIDE:",
    Action: ":",
  };
  const HOSTILE = [
    " /* a */".repeat(2000) + " x",
    "/**/".repeat(4000) + "x",
    " ".repeat(4000) + "x",
    " /*" + " *".repeat(4000) + "/ x",
  ];

  test("is refused at once by every block rule", () => {
    expect(rules.length).toBe(12);
    for (const [name, { begin }] of rules) {
      const mark = MARKS[name.replace(/^(?:MidLine)?Block/, "")]!;
      const lead = name.startsWith("MidLine") ? "|" : "";
      const re = new RegExp(begin!, "muy");
      for (const tail of ["", ...HOSTILE]) {
        const line = `${lead}${mark}${tail}`;
        re.lastIndex = lead.length;
        const start = performance.now();
        const matched = re.test(line);
        const elapsed = performance.now() - start;
        expect(matched, `${name} on ${line.slice(0, 40)}`).toBe(tail === "");
        expect(elapsed, `${name} on ${line.slice(0, 40)}`).toBeLessThan(1000);
      }
    }
  });
});
