import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, reportText } from "../reportText";

const URI = "file:///main.sd";

function diagnosticsOf(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as any);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  const lines = text.split("\n");
  return {
    program,
    diagnostics: (program.diagnostics?.[URI] ?? []).map((d) => ({
      message: reportText(d),
      severity: d.severity,
      text:
        d.range.start.line === d.range.end.line
          ? lines[d.range.start.line]!.slice(d.range.start.character, d.range.end.character)
          : "",
    })),
  };
}

const RAFFLES = (aliases: string) => `define character.raffles {
  name = "RAFFLES"
  aliases = ${aliases}
}

define character.bunny {
  name = "BUNNY"
}
`;

const scene = (cues: string) => `
scene start
${cues}end
`;

describe("`aliases` on a character (#2282)", () => {
  test("compiles as a list of strings, and a cue under an alias names the character with no warning", () => {
    const { program, diagnostics } = diagnosticsOf(
      RAFFLES(`{ "STRANGER", 'STRANGER?' }`) + scene(`  STRANGER:\n    Hello.\n  STRANGER? (O.S.) [<]:\n    Bunny--?\n`),
    );
    expect(diagnostics).toEqual([]);
    expect(program.context?.["character"]?.["raffles"]?.aliases).toEqual(["STRANGER", "STRANGER?"]);
  });

  test("a cue that is no character's name or alias still cannot find its character", () => {
    const { diagnostics } = diagnosticsOf(RAFFLES(`{ "STRANGER" }`) + scene(`  Stranger:\n    Hello.\n`));
    expect(diagnostics).toEqual([
      { message: coded("unresolved-name", { type: "character", name: "Stranger" }), severity: 2, text: "Stranger" },
    ]);
  });

  test.each([
    ["a value that is not a string", `{ "STRANGER", 3 }`, "3", coded("unquoted-alias")],
    ["a value that is not a list", `"STRANGER"`, `"STRANGER"`, coded("unquoted-alias")],
    ["an empty alias", `{ "STRANGER", "" }`, `""`, coded("empty-alias")],
    ["the character's own `name`", `{ "RAFFLES" }`, "RAFFLES", "`RAFFLES` already names this character"],
    ["the character's own define name", `{ "raffles" }`, "raffles", "`raffles` already names this character"],
    ["another character's `name`", `{ "BUNNY" }`, "BUNNY", coded("alias-of-other-character", { alias: "BUNNY", character_other: "bunny", character: "raffles" })],
    ["another character's define name", `{ "bunny" }`, "bunny", coded("alias-of-other-character", { alias: "bunny", character_other: "bunny", character: "raffles" })],
  ])("%s is an error on the alias", (_label, aliases, text, message) => {
    const { diagnostics } = diagnosticsOf(RAFFLES(aliases) + scene(`  Hello.\n`));
    expect(diagnostics).toEqual([{ message: expect.stringContaining(message), severity: 1, text }]);
  });

  test("an escaped alias is checked by the name it spells", () => {
    expect(diagnosticsOf(RAFFLES(`{ "\\82AFFLES" }`) + scene(`  Hello.\n`)).diagnostics).toEqual([
      {
        message: expect.stringContaining(coded("alias-of-own-name", { alias: "RAFFLES" })),
        severity: 1,
        text: "\\82AFFLES",
      },
    ]);
    expect(
      diagnosticsOf(RAFFLES(`{ "VISITOR", "\\86ISITOR" }`) + scene(`  Hello.\n`)).diagnostics,
    ).toEqual([
      { message: coded("repeated-alias", { alias: "VISITOR" }), severity: 1, text: "VISITOR" },
      { message: coded("repeated-alias", { alias: "VISITOR" }), severity: 1, text: "\\86ISITOR" },
    ]);
  });

  test("the same alias twice in one list is an error on each", () => {
    const { diagnostics } = diagnosticsOf(
      RAFFLES(`{ "STRANGER", "STRANGER?", "STRANGER" }`) + scene(`  Hello.\n`),
    );
    expect(diagnostics).toEqual([
      { message: coded("repeated-alias", { alias: "STRANGER" }), severity: 1, text: "STRANGER" },
      { message: coded("repeated-alias", { alias: "STRANGER" }), severity: 1, text: "STRANGER" },
    ]);
  });

  test("an edit to another character revalidates the aliases and cues it affects, as a cold compile does", () => {
    const text = RAFFLES(`{ "STRANGER" }`) + scene(`  STRANGER:\n    Hello.\n`);
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
    } as any);
    const messages = () =>
      (compiler.compile({ textDocument: { uri: URI } }).program.diagnostics?.[URI] ?? []).map(
        (d) => `${d.range.start.line}:${d.range.start.character} ${reportText(d)}`,
      );
    const cold = (source: string) => {
      const fresh = new SparkdownCompiler();
      fresh.configure({
        files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" }],
      } as any);
      return (fresh.compile({ textDocument: { uri: URI } }).program.diagnostics?.[URI] ?? []).map(
        (d) => `${d.range.start.line}:${d.range.start.character} ${reportText(d)}`,
      );
    };
    let current = text;
    const edit = (find: string, replace: string, version: number) => {
      const offset = current.indexOf(find);
      const at = (o: number) => {
        const lines = current.slice(0, o).split("\n");
        return { line: lines.length - 1, character: lines.at(-1)!.length };
      };
      compiler.updateDocument({
        textDocument: { uri: URI, version },
        contentChanges: [{ range: { start: at(offset), end: at(offset + find.length) }, text: replace }],
      } as any);
      current = current.slice(0, offset) + replace + current.slice(offset + find.length);
    };

    expect(messages()).toEqual([]);
    edit(`name = "BUNNY"`, `name = "STRANGER"`, 2);
    const clash = messages();
    expect(clash).toEqual([`2:15 ${coded("alias-of-other-character", { alias: "STRANGER", character_other: "bunny", character: "raffles" })}`]);
    expect(clash).toEqual(cold(current));
    edit(`name = "STRANGER"`, `name = "BUNNY"\n  aliases = { "STRANGER" }`, 3);
    const shared = messages();
    expect(shared).toEqual([
      `11:2 ${coded("ambiguous-alias", { cue: "STRANGER", characters: "`raffles`", character_last: "bunny", cues: ["STRANGER as raffles", "STRANGER as bunny"] })}`,
    ]);
    expect(shared).toEqual(cold(current));
    edit(`\n  aliases = { "STRANGER" }\n}\n\nscene`, `\n}\n\nscene`, 4);
    expect(messages()).toEqual([]);
  });

  test("a cue that is an alias of two characters warns that the line names neither, and does not warn that it cannot find a character", () => {
    const { diagnostics } = diagnosticsOf(
      `define character.raffles {
  name = "RAFFLES"
  aliases = { "???" }
}

define character.bunny {
  name = "BUNNY"
  aliases = { "???" }
}
` + scene(`  ???:\n    You don't remember me?\n`),
    );
    expect(diagnostics).toEqual([
      {
        message:
          coded("ambiguous-alias", { cue: "???", characters: "`raffles`", character_last: "bunny", cues: ["??? as raffles", "??? as bunny"] }),
        severity: 2,
        text: "???",
      },
    ]);
  });
});
