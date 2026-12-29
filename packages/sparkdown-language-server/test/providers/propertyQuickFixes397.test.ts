import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import {
  IGNORED_LIST_FIELD_CODE,
  type SparkDiagnostic,
} from "@impower/sparkdown/src/compiler/types";
import { describe, expect, test, vi } from "vitest";
import { TextDocument } from "vscode-languageserver-textdocument";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";
import { getCodeActions, type ActionableDiagnostic } from "../../src/utils/providers/getCodeActions";

const MAIN = "file://proj/main.sd";
const isPropertyCode = (code: unknown) => code === IGNORED_LIST_FIELD_CODE || /^(?:redundant-declare$|unknown-property)/.test(String(code));

const lines = (...text: string[]) => text.join("\n");

const SPELL = lines(
  "scene start",
  "  A coin.",
  "end",
  "",
  "define spell {",
  "  power = 1",
  "  [\"cast time\"] = 1",
  "  school {",
  "    element = \"fire\"",
  "  }",
  "  timing {",
  "    duration = 1",
  "    direction = 1",
  "  }",
  "  parts {",
  "    slot = 1",
  "    slop = 1",
  "  }",
  "}",
  "",
  "define spell.mine {",
  "",
);

const spell = (...body: string[]) => SPELL + lines(...body, "}", "");

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS },
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler.compile({ textDocument: { uri: MAIN } }).program;
};

const reported = (text: string): SparkDiagnostic[] =>
  (compile(text).diagnostics?.[MAIN] ?? []).filter(({ code }) => isPropertyCode(code));

const only = (text: string): SparkDiagnostic => {
  const found = reported(text);
  expect(found).toHaveLength(1);
  return found[0]!;
};

const fixes = (text: string, diagnostic: ActionableDiagnostic) => {
  const document = TextDocument.create(MAIN, "sparkdown", 1, text);
  return getCodeActions(document, [diagnostic]).map(({ title, kind, isPreferred, edit }) => ({
    title,
    kind,
    preferred: isPreferred,
    text: TextDocument.applyEdits(document, edit!.changes![MAIN]!),
  }));
};

const quickfix = (title: string, preferred: boolean, text: string) => ({ title, kind: "quickfix", preferred, text });

const offered = (...body: string[]) => fixes(spell(...body), only(spell(...body)));

describe("the quick fixes of an unknown property", { timeout: 600000 }, () => {
  test("write `declare` before a property near no other", () => {
    expect(offered("  zzqx = 1")).toEqual([
      quickfix("Write `declare zzqx`", true, spell("  declare zzqx = 1")),
    ]);
  });

  test("put the suggested name first, and `declare` after it", () => {
    expect(offered("  powr = 2")).toEqual([
      quickfix("Use power instead", true, spell("  power = 2")),
      quickfix("Write `declare powr`", false, spell("  declare powr = 2")),
    ]);
  });

  test("offer each close name, the closest preferred", () => {
    expect(only(spell("  timing {", "    durction = 2", "  }"))).toMatchObject({
      code: "unknown-property-with-matches",
      data: { values: { matches: "`duration`, `direction`" } },
    });
    expect(offered("  timing {", "    durction = 2", "  }")).toEqual([
      quickfix("Use duration instead", true, spell("  timing {", "    duration = 2", "  }")),
      quickfix("Use direction instead", false, spell("  timing {", "    direction = 2", "  }")),
      quickfix("Write `declare durction`", false, spell("  timing {", "    declare durction = 2", "  }")),
    ]);
  });

  test("keep the order the type declares for names that are equally close", () => {
    expect(offered("  parts {", "    slox = 2", "  }").map(({ title, preferred }) => [title, preferred])).toEqual([
      ["Use slot instead", true],
      ["Use slop instead", false],
      ["Write `declare slox`", false],
    ]);
  });

  test("write `declare` before a block and before a bracketed name", () => {
    expect(offered("  hoard {", "    gold = 1", "  }")).toEqual([
      quickfix("Write `declare hoard`", true, spell("  declare hoard {", "    gold = 1", "  }")),
    ]);
    expect(offered("  [\"z q\"] = 1")).toEqual([
      quickfix("Write `declare [\"z q\"]`", true, spell("  declare [\"z q\"] = 1")),
    ]);
  });

  test.each(["store", "read", "write", "const", "local"])("write `declare` ahead of `%s`", (word) => {
    const [fix] = offered(`  ${word} mood = 1`);
    expect(fix).toEqual(quickfix(`Write \`declare ${word} mood\``, true, spell(`  declare ${word} mood = 1`)));
    expect(only(spell(`  ${word} mood = 1`)).data.values.declaration).toBe(`${word} mood`);
    expect(reported(fix!.text)).toEqual([]);
  });

  test("write `declare` ahead of the word before a block, and replace the name after it", () => {
    expect(offered("  store hoard {", "    gold = 1", "  }")).toEqual([
      quickfix("Write `declare store hoard`", true, spell("  declare store hoard {", "    gold = 1", "  }")),
    ]);
    expect(offered("  store powr = 2")).toEqual([
      quickfix("Use power instead", true, spell("  store power = 2")),
      quickfix("Write `declare store powr`", false, spell("  declare store powr = 2")),
    ]);
  });

  test("keep `store` apart from the name when brackets touch it", () => {
    const fixed = offered("  store[\"powr\"] = 2");
    expect(fixed).toEqual([
      quickfix("Use power instead", true, spell("  store power = 2")),
      quickfix("Write `declare store[\"powr\"]`", false, spell("  declare store[\"powr\"] = 2")),
    ]);
    expect(fixed.map(({ text }) => reported(text))).toEqual([[], []]);
    expect(offered("  store[\"cast_time\"] = 2")[0]!.text).toBe(spell("  store[\"cast time\"] = 2"));
  });

  test("write no second `declare` after one the define could not read", () => {
    expect(offered("  store declare mood = 1")).toEqual([]);
  });

  test("replace a name in brackets inside a table with one in quotes", () => {
    const [fix, ...others] = offered("  school = { [\"elemnt\"] = \"ice\" }");
    expect(fix).toEqual(quickfix("Use \"element\" instead", true, spell("  school = { [\"element\"] = \"ice\" }")));
    expect(others).toEqual([]);
    expect(compile(fix!.text).diagnostics?.[MAIN] ?? []).toEqual(compile(spell("  power = 2")).diagnostics?.[MAIN] ?? []);
    expect(offered("  timing = { [ 'durction' ] = 2 }")).toEqual([
      quickfix("Use \"duration\" instead", true, spell("  timing = { [ \"duration\" ] = 2 }")),
      quickfix("Use \"direction\" instead", false, spell("  timing = { [ \"direction\" ] = 2 }")),
    ]);
  });

  test("replace a name with one that needs brackets, and a bracketed name with one that needs none", () => {
    expect(offered("  cast_time = 2")[0]).toEqual(
      quickfix("Use [\"cast time\"] instead", true, spell("  [\"cast time\"] = 2")),
    );
    expect(offered("  [\"powr\"] = 2")[0]).toEqual(quickfix("Use power instead", true, spell("  power = 2")));
  });

  test("replace a keyframe position in its parentheses, in a block over a held effect (I-4799)", () => {
    const held = (position: string) =>
      lines(
        "define texteffect.nod {",
        "  timing { duration = 1 }",
        "}",
        "define hero {",
        "  effect = texteffect.nod",
        "}",
        "define hero.ann {",
        "  effect {",
        "    keyframes {",
        "      (from) { opacity = 0 }",
        `      ${position} { opacity = 1 }`,
        "    }",
        "  }",
        "}",
        "",
      );
    expect(fixes(held("(too)"), only(held("(too)")))).toEqual([
      quickfix("Use (to) instead", true, held("(to)")),
      quickfix("Write `declare (too)`", false, held("declare (too)")),
    ]);
    expect(reported(held("(to)"))).toEqual([]);
  });

  test("offer only `declare`, not preferred, for a property that belongs in another block", () => {
    expect(offered("  element = \"ice\"")).toEqual([
      quickfix("Write `declare element`", false, spell("  declare element = \"ice\"")),
    ]);
  });

  test("offer no `declare` inside a table, where it cannot be written", () => {
    expect(offered("  school = { zzqx = 1 }")).toEqual([]);
    expect(offered("  school = { elemnt = \"ice\" }")).toEqual([
      quickfix("Use element instead", true, spell("  school = { element = \"ice\" }")),
    ]);
  });

  test("clear the report, or name a property the type has", () => {
    for (const body of [["  zzqx = 1"], ["  powr = 2"], ["  hoard {", "    gold = 1", "  }"], ["  [\"z q\"] = 1"]]) {
      for (const { text } of offered(...body)) {
        expect(reported(text)).toEqual([]);
      }
    }
  });

  test("are not offered once the name has been typed on", () => {
    const text = spell("  powr = 2");
    expect(fixes(spell("  powry = 2"), only(text))).toEqual([]);
    const declared = spell("  zzqx = 2");
    expect(fixes(spell("  zzqxy = 2"), only(declared))).toEqual([]);
  });

  test("are the same for a built-in type", () => {
    const text = lines("scene start", "  A coin.", "end", "", "define animation.fade {", "  timing {", "    durration = 1", "  }", "}", "");
    expect(fixes(text, only(text))).toEqual([
      quickfix("Use duration instead", true, text.replace("durration", "duration")),
      quickfix("Write `declare durration`", false, text.replace("durration", "declare durration")),
    ]);
  });
});

describe("the quick fix of a redundant `declare`", { timeout: 600000 }, () => {
  test("removes the word and the space after it", () => {
    expect(offered("  declare power = 2")).toEqual([quickfix("Remove `declare`", true, spell("  power = 2"))]);
    expect(offered("  declare \t power = 2")).toEqual([quickfix("Remove `declare`", true, spell("  power = 2"))]);
    expect(offered("  declare school {", "    element = \"ice\"", "  }")).toEqual([
      quickfix("Remove `declare`", true, spell("  school {", "    element = \"ice\"", "  }")),
    ]);
    expect(reported(spell("  power = 2"))).toEqual([]);
  });

  test("is not offered once the word is another", () => {
    expect(fixes(spell("  declared = 2"), only(spell("  declare power = 2")))).toEqual([]);
  });
});

describe("in an `override` or a `replace`", () => {
  const MINE = spell("  power = 3") + "\n";
  const amended = (header: string, ...body: string[]) => MINE + lines(`${header} {`, ...body, "}", "");
  const fixed = (text: string) => fixes(text, only(text));

  test.each(["override spell.mine", "replace spell.mine", "override spell"])("the body of `%s` has the same fixes", (header) => {
    expect(fixed(amended(header, "  zzqx = 1"))).toEqual([
      quickfix("Write `declare zzqx`", true, amended(header, "  declare zzqx = 1")),
    ]);
    expect(fixed(amended(header, "  powr = 2"))).toEqual([
      quickfix("Use power instead", true, amended(header, "  power = 2")),
      quickfix("Write `declare powr`", false, amended(header, "  declare powr = 2")),
    ]);
    expect(fixed(amended(header, "  timing {", "    durction = 2", "  }"))).toEqual([
      quickfix("Use duration instead", true, amended(header, "  timing {", "    duration = 2", "  }")),
      quickfix("Use direction instead", false, amended(header, "  timing {", "    direction = 2", "  }")),
      quickfix("Write `declare durction`", false, amended(header, "  timing {", "    declare durction = 2", "  }")),
    ]);
    expect(fixed(amended(header, "  store mood = 1"))).toEqual([
      quickfix("Write `declare store mood`", true, amended(header, "  declare store mood = 1")),
    ]);
    expect(fixed(amended(header, "  declare power = 2"))).toEqual([
      quickfix("Remove `declare`", true, amended(header, "  power = 2")),
    ]);
    for (const body of ["  declare zzqx = 1", "  power = 2"]) expect(reported(amended(header, body))).toEqual([]);
  });

  test.each([
    ["override spell.mien", "mine", "override spell.mine"],
    ["replace spell.mien", "mine", "replace spell.mine"],
    ["override spel.mine", "spell", "override spell.mine"],
    ["override spel", "spell", "override spell"],
    ["override config.asets", "assets", "override config.assets"],
    ["replace layout mian", "main", "replace layout main"],
    ["replace component crad", "card", "replace component card"],
  ])("`%s` can use the name of a definition", (header, name, right) => {
    const targets = (text: string) =>
      (compile(text).diagnostics?.[MAIN] ?? []).filter(({ code }) => /^(?:amend-target|unknown-(?:override|replace)-kind)/.test(String(code)));
    const textOf = (written: string) => `${MINE}component card {\n  stage\n}\n\n${written} {\n}\n`;
    const found = targets(textOf(header));
    expect(found).toHaveLength(1);
    expect(fixes(textOf(header), found[0]!)).toEqual([quickfix(`Use ${name} instead`, true, textOf(right))]);
    expect(targets(textOf(right))).toEqual([]);
  });

  test.each(["override", "replace"])("`%s view.mine` can use a kind with a like name", (word) => {
    const textOf = (kind: string) =>
      lines("define views {", "  power = 1", "}", "", "define views.mine {", "}", "", `${word} ${kind}.mine {`, "}", "");
    const found = (compile(textOf("view")).diagnostics?.[MAIN] ?? []).filter(({ code }) => /^(?:amend-target|unknown-(?:override|replace)-kind)/.test(String(code)));
    expect(found).toHaveLength(1);
    expect(fixes(textOf("view"), found[0]!)).toEqual([quickfix("Use views instead", true, textOf("views"))]);
  });
});

describe("a property quick fix", { timeout: 600000 }, () => {
  test("is not offered for a property a list ignores", () => {
    const text = lines(
      "scene start",
      "  A coin.",
      "end",
      "",
      "define animation.pulse {",
      "  keyframes {",
      "    {",
      "      opacity = 0",
      "    }",
      "    easing = \"ease-in\"",
      "  }",
      "}",
      "",
    );
    const ignored = only(text);
    expect(ignored.code).toBe(IGNORED_LIST_FIELD_CODE);
    expect(fixes(text, ignored)).toEqual([]);
  });

  test.each([
    [["  powr = 2"]],
    [["  zzqx = 2"]],
    [["  declare power = 2"]],
    [["  timing {", "    durction = 2", "  }"]],
    [["  school = { zzqx = 1 }"]],
  ])("comes from the diagnostic's data, whatever its message says: %j", (body) => {
    const text = spell(...body);
    const diagnostic = only(text);
    const written = fixes(text, diagnostic);
    expect(fixes(text, { ...diagnostic, message: "Reworded." })).toEqual(written);
    expect(fixes(text, { ...diagnostic, message: { kind: "markdown", value: "Reworded." } })).toEqual(written);
    expect(fixes(text, { ...diagnostic, data: undefined })).toEqual([]);
  });

  test("is carried in the diagnostic's data, by offset, for a client that asks for no code actions", () => {
    const text = spell("  powr = 2", "  declare power = 2");
    const program = compile(text);
    const workspace = Object.create(SparkdownLanguageServerWorkspace.prototype) as SparkdownLanguageServerWorkspace;
    const documents = new SparkdownDocumentRegistry([]);
    documents.add({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text } });
    Object.assign(workspace, { _documents: documents, _watchedFiles: new Map() });
    const sent = workspace.getDiagnostics(program, MAIN).filter(({ code }) => isPropertyCode(code));
    const name = text.indexOf("powr");
    const word = text.lastIndexOf("declare");
    expect(sent.map(({ data }) => data)).toEqual([
      [
        {
          name: "Use power instead",
          done: "Changed to power.",
          expect: "powr",
          kind: "name",
          changes: [{ from: name, to: name + "powr".length, insert: "power" }],
        },
        {
          name: "Write `declare powr`",
          done: "Changed to `declare powr`.",
          expect: "powr",
          kind: "name",
          changes: [{ from: name, to: name, insert: "declare " }],
        },
      ],
      [
        {
          name: "Remove `declare`",
          done: "Removed `declare`.",
          expect: "declare",
          kind: "name",
          changes: [{ from: word, to: word + "declare ".length, insert: "" }],
        },
      ],
    ]);
  });
});
