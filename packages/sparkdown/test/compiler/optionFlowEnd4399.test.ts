import { describe, expect, test } from "vitest";
import { compileScript, programSession } from "../program/programHarness";
import { divergedFields, fieldSig } from "./programSignature";

const script = (option: string, gap: string, line: string) =>
  `scene start
  choose
    ${option}
${gap}      ${line}
    + [Stay]
      Stayed.
  end
  After.
end
`;

const OPTIONS = ["+ Go", "* Go", "+ [Go] I went", "+ [Go]", "+ Go # tag"];

const GAPS: [string, string][] = [
  ["directly under it", ""],
  ["after a blank line", "\n"],
  ["after thirty blank lines", "\n".repeat(30)],
  ["after a line comment", "      // note\n"],
  ["after a block comment", "      /* note */\n"],
];

const EDITS: [string, string][] = [
  ["done", "donex"],
  ["donex", "done"],
  ["fin", "finx"],
  ["finx", "fin"],
];

const COMMENTS = ["// note", "/* note */"];

describe.each(COMMENTS)("%s compiles as a blank line does", (comment) => {
  test.each(["done", "fin"])("between an option and %s", (end) => {
    const compiled = (line: string) =>
      fieldSig(compileScript(script("+ Go", line, end)).program);
    expect(divergedFields(compiled(`      ${comment}\n`), compiled("\n"))).toEqual([]);
  });

  test.each(["done", "fin"])("after %s", (end) => {
    const compiled = (line: string) =>
      fieldSig(compileScript(`scene start\n  Hello.\n  ${end}\n${line}end\n`).program);
    expect(divergedFields(compiled(`  ${comment}\n`), compiled("\n"))).toEqual([]);
  });
});

describe("an edit of the line under an option compiles as a fresh compile does", () => {
  describe.each(OPTIONS)("%s", (option) => {
    describe.each(GAPS)("%s", (_, gap) => {
      test.each(EDITS)("%s becomes %s, and back", (from, to) => {
        const session = programSession(script(option, gap, from));
        const compare = (line: string) => {
          const text = script(option, gap, line);
          expect(session.text).toBe(text);
          expect(
            divergedFields(fieldSig(session.program), fieldSig(compileScript(text).program)),
          ).toEqual([]);
        };
        session.edit(`      ${from}\n`, `      ${to}\n`);
        compare(to);
        session.edit(`      ${to}\n`, `      ${from}\n`);
        compare(from);
      });
    });
  });

  test("a line put between an option and its done", () => {
    const session = programSession(script("+ Go", "", "done"));
    session.edit("      done\n", "      Went.\n      done\n");
    const fresh = compileScript(script("+ Go", "      Went.\n", "done")).program;
    expect(divergedFields(fieldSig(session.program), fieldSig(fresh))).toEqual([]);
  });

  test("the line between an option and its done taken out", () => {
    const session = programSession(script("+ Go", "      Went.\n", "done"));
    session.edit("      Went.\n", "");
    const fresh = compileScript(script("+ Go", "", "done")).program;
    expect(divergedFields(fieldSig(session.program), fieldSig(fresh))).toEqual([]);
  });

  describe.each(GAPS)("a gated option, its line %s", (_, gap) => {
    const gated = (line: string) => `store open = true
scene start
  choose
    + [Early]
      Early.
    if open then
      + One
        One went.
      + Go
${gap}        ${line}
    end
    + [Stay]
      Stayed.
  end
  After.
end
`;
    test.each(EDITS)("%s becomes %s, and back", (from, to) => {
      const session = programSession(gated(from));
      for (const [was, now] of [[from, to], [to, from]] as const) {
        session.edit(`        ${was}\n`, `        ${now}\n`);
        expect(session.text).toBe(gated(now));
        const fresh = compileScript(gated(now)).program;
        expect(divergedFields(fieldSig(session.program), fieldSig(fresh))).toEqual([]);
      }
    });
  });

  test("an option in a block inside another option", () => {
    const nested = (line: string) => `scene start
  choose
    + Outer
      if true then
        choose
          + Go
            ${line}
          + [Stay]
            Stayed.
        end
      end
    + [Leave]
      Left.
  end
  After.
end
`;
    const session = programSession(nested("done"));
    session.edit("done\n", "donex\n");
    const fresh = compileScript(nested("donex")).program;
    expect(divergedFields(fieldSig(session.program), fieldSig(fresh))).toEqual([]);
  });
});
