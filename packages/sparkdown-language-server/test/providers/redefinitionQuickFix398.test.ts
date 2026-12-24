import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { REDEFINITION_CODE, type SparkDiagnostic } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, test, vi } from "vitest";
import { TextDocument } from "vscode-languageserver-textdocument";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { getCodeActions } from "../../src/utils/providers/getCodeActions";

const MAIN = "file://proj/main.sd";
const SCENE = "\nscene start\n  A coin.\n  fin\nend\n";

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS },
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler.compile({ textDocument: { uri: MAIN } }).program;
};

const problems = (text: string): SparkDiagnostic[] =>
  (compile(text).diagnostics?.[MAIN] ?? []).filter(({ severity }) => severity! <= 2);

const only = (text: string): SparkDiagnostic => {
  const found = problems(text);
  expect(found.map(({ code }) => code)).toEqual([REDEFINITION_CODE]);
  return found[0]!;
};

const fixes = (text: string, diagnostic: SparkDiagnostic) => {
  const document = TextDocument.create(MAIN, "sparkdown", 1, text);
  return getCodeActions(document, [diagnostic]).map(({ title, kind, isPreferred, edit }) => ({
    title,
    kind,
    preferred: isPreferred,
    text: TextDocument.applyEdits(document, edit!.changes![MAIN]!),
  }));
};

const LITERALS: Readonly<Record<string, string>> = { number: "0.25", string: '"changed"', boolean: "true" };
const EDITOR_ONLY: ReadonlySet<string> = new Set(["$range", "$link"]);

const published = (text: string) => {
  const { context, sparkle } = compile(text);
  const { layouts, screens, components } = sparkle ?? {};
  const played = (value: unknown) =>
    JSON.parse(JSON.stringify(value ?? null, (key, held) => (EDITOR_ONLY.has(key) ? undefined : held)));
  return played({ context, layouts, screens, components });
};

const BODY = ' {\n  text "Mine"\n}\n';

describe("the quick fix of a redefinition", { timeout: 600000 }, () => {
  test.each([
    ["define config.assets", " {\n  predict_distance = 10\n}\n", "override config.assets"],
    ["define style.button", " {\n  opacity = 0.5\n}\n", "override style.button"],
    ["define  animation.pulse", " {\n  timing {\n    duration = 7\n  }\n}\n", "override animation.pulse"],
    ["define animation", " {\n  timing {\n    duration = 7\n  }\n}\n", "override animation"],
    ["define config", " {\n}\n", "override config"],
    ["layout main", BODY, "replace layout main"],
    ["layout dialogue", ` in textbox${BODY}`, "replace layout dialogue"],
    ["layout loading", ` as main${BODY}`, "replace layout loading"],
    ["layout main", ` as main${BODY}`, "replace layout main"],
    ["screen textbox", BODY, "replace screen textbox"],
  ])("on `%s` writes the word, and the program stays the same", (header, rest, fixed) => {
    const before = `${header}${rest}${SCENE}`;
    const after = `${fixed}${rest}${SCENE}`;
    const warning = only(before);
    expect(warning.severity).toBe(2);
    expect(fixes(before, warning)).toEqual([
      { title: `Write \`${fixed}\``, kind: "quickfix", preferred: true, text: after },
    ]);
    expect(problems(after)).toEqual([]);
    expect(published(after)).toEqual(published(before));
  });

  test.each([
    ["define character.mia", " {\n}\n", "override character.mia", 1],
    ["define item", " {\n}\n", "override item", 1],
    ["define style.gadget", " {\n  opacity = 1\n}\n", "override style.gadget", 2],
    ["layout menu", BODY, "replace layout menu", 2],
    ["screen menu", BODY, "replace screen menu", 2],
    ["component gadget", `(title)${BODY}`, "replace component gadget", 2],
  ] as const)("on the second `%s` of a project clears the report", (header, rest, fixed, severity) => {
    const first = `${header}${rest.replace("Mine", "First").replace("opacity = 1", "width = 2")}`;
    const before = `${first}${header}${rest}${SCENE}`;
    const error = only(before);
    expect(error.severity).toBe(severity);
    const after = `${first}${fixed}${rest}${SCENE}`;
    expect(fixes(before, error)).toEqual([
      { title: `Write \`${fixed}\``, kind: "quickfix", preferred: true, text: after },
    ]);
    expect(problems(after)).toEqual([]);
    if (severity === 2) expect(published(after)).toEqual(published(before));
  });

  test("keeps the program the same for one definition of every built-in kind that has a plain value to set", () => {
    const kinds = Object.entries(compile(SCENE).context!).flatMap(([kind, structs]) => {
      for (const [name, struct] of Object.entries(structs as Record<string, Record<string, unknown>>)) {
        if (kind === "script" || name.startsWith("$") || !/^\w+$/.test(name)) continue;
        const [key, held] = Object.entries(struct).find(([field, value]) => /^\w+$/.test(field) && typeof value in LITERALS) ?? [];
        if (key) return [`${kind}.${name} {\n  ${key} = ${LITERALS[typeof held]}\n}\n${SCENE}`];
      }
      return [];
    });
    expect(kinds.length).toBeGreaterThan(5);
    for (const rest of kinds) {
      const before = `define ${rest}`;
      const [warning] = problems(before).filter(({ code }) => code === REDEFINITION_CODE);
      expect(warning, rest).toBeDefined();
      const [fix] = fixes(before, warning!);
      expect(fix!.text).toBe(`override ${rest}`);
      expect(published(fix!.text), rest).toEqual(published(before));
    }
  });

  test("puts `declare` before each property the kind does not have yet, so no other report appears", () => {
    const source = (keyword: string, declare: string) =>
      `${keyword} character {
  name = "Nobody"
  ${declare}store trust = 0
  ${declare}["pen name"] = ""
  ${declare}mood {
    level = 1
  }
}

define character.mia {
  trust = 2
  mood {
    level = 3
  }
}
${SCENE}`;
    const before = source("define", "");
    const after = source("override", "declare ");
    expect(fixes(before, only(before))).toEqual([
      { title: "Write `override character`", kind: "quickfix", preferred: true, text: after },
    ]);
    expect(problems(after)).toEqual([]);
    expect(published(after)).toEqual(published(before));
  });

  test("on a repeated kind of the project, only what the earlier one lacks is declared", () => {
    const first = "define item {\n  weight = 1\n  use {\n    count = 1\n  }\n}\n";
    const second = (keyword: string, declare: string) =>
      `${keyword} item {\n  weight = 2\n  use {\n    count = 2\n    ${declare}limit = 3\n  }\n  ${declare}price = 4\n}\n`;
    const before = `${first}${second("define", "")}${SCENE}`;
    const after = `${first}${second("override", "declare ")}${SCENE}`;
    expect(fixes(before, only(before)).map(({ text }) => text)).toEqual([after]);
    expect(problems(after)).toEqual([]);
  });

  test("is not offered once a property it would declare has moved", () => {
    const text = `define character {\n  mood = 1\n}\n${SCENE}`;
    expect(fixes(text.replace("  mood", "    mood"), only(text))).toEqual([]);
  });

  test.each([
    ["layout menu", `layout base${BODY}`],
    ["component gadget", `component base${BODY}`],
  ])("on a second `%s as base` of a project keeps the parent and the program", (header, base) => {
    const before = `${base}${header}${BODY}${header} as base${BODY}${SCENE}`;
    const after = `${base}${header}${BODY}replace ${header} as base${BODY}${SCENE}`;
    expect(fixes(before, only(before)).map(({ text }) => text)).toEqual([after]);
    expect(problems(after)).toEqual([]);
    expect(published(after)).toEqual(published(before));
  });

  test.each([
    "define style.button as text {\n}\n",
    "define tool {\n}\ndefine tool.big {\n}\ndefine tool.axe {\n}\ndefine tool.axe as big {\n}\n",
  ])("is not offered on %s", (definitions) => {
    const text = `${definitions}${SCENE}`;
    expect(fixes(text, only(text))).toEqual([]);
  });

  test("is not offered once the header reads otherwise", () => {
    const text = `define config.assets {\n}\n${SCENE}`;
    const warning = only(text);
    expect(fixes(text.replace("config.assets", "config.assetz"), warning)).toEqual([]);
    expect(fixes(text.replace("define ", "defined"), warning)).toEqual([]);
  });
});
