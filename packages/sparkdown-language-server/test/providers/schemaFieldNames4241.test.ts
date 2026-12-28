import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { describe, expect, test, vi } from "vitest";
import { type TextEdit } from "vscode-languageserver";
import { compileProject, complete } from "./completionHarness";
import { reportText } from "../../../sparkdown/test/reportText";

const URI = "file:///proj/main.sd";
const CONTROL = "not_a_field_of_any_kind";
const KINDS_OPEN_TO_ANY_PROPERTY = ["style", "ui"];
const UNKNOWN = /^unknown-property.*"property":"([^"]+)"/;

vi.setConfig({ testTimeout: 1_200_000 });

const isTable = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isReference = (value: unknown) => isTable(value) && "$type" in value;

const writeFields = (fields: Record<string, unknown>, indent: string): string[] => [
  ...Object.entries(fields)
    .filter(([key]) => !key.startsWith("$"))
    .flatMap(([key, value]) => writeField(key, value, indent)),
  `${indent}${CONTROL} = 1`,
];

const writeField = (key: string, value: unknown, indent: string): string[] => {
  if (isTable(value)) {
    return [`${indent}${key} {`, ...writeFields(value, `${indent}  `), `${indent}}`];
  }
  const first = Array.isArray(value) ? value[0] : value;
  if (isTable(first) && !isReference(first)) {
    return [
      `${indent}${key} {`,
      `${indent}  {`,
      ...writeFields(first, `${indent}    `),
      `${indent}  }`,
      `${indent}}`,
    ];
  }
  return [`${indent}${key} = ${typeof first === "number" ? first : `"${isTable(first) ? "" : first}"`}`];
};

const unknownProperties = (text: string): string[] => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS },
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const { program } = compiler.compile({ textDocument: { uri: URI } } as never);
  return Object.values(program.diagnostics ?? {})
    .flat()
    .map(({ code, data, message }) => UNKNOWN.exec(reportText({ code, message, data }))?.[1])
    .filter((key) => key !== undefined);
};

const schemas = Object.entries(DEFAULT_SCHEMA_DEFINITIONS as Record<string, { $schema: Record<string, unknown> }>);

describe("built-in schemas name the fields their kinds have", () => {
  test.each(schemas)("%s", (type, { $schema }) => {
    const fields = writeFields($schema, "  ");
    const controls = fields.filter((line) => line.trim() === `${CONTROL} = 1`).map(() => CONTROL);
    const text = [`define ${type}.mine {`, ...fields, "}", ""].join("\n");
    expect(unknownProperties(text)).toEqual(KINDS_OPEN_TO_ANY_PROPERTY.includes(type) ? [] : controls);
  });
});

describe("completion offers the words of a font and an ease", () => {
  const programs = {
    font: compileProject("define font.mine {\n}\n"),
    ease: compileProject("define ease.mine {\n}\n"),
  };

  const completing = (type: keyof typeof programs, line: string) =>
    complete(`define ${type}.mine {\n  ${line}\n}\n`, {
      program: programs[type],
      config: { definitions: { schemas: DEFAULT_SCHEMA_DEFINITIONS } },
    });

  const accepted = (line: string, label: string) => {
    const edit = completing("font", line).items.find((item) => item.label === label)?.textEdit as TextEdit | undefined;
    if (!edit) return undefined;
    const written = `  ${line.replace("@1", "")}`;
    return written.slice(0, edit.range.start.character) + edit.newText + written.slice(edit.range.end.character);
  };

  test("font_style", () => {
    expect(completing("font", "font_style = @1").labels).toEqual(
      expect.arrayContaining(["normal", "italic", "oblique"]),
    );
  });

  test("the refused name style is offered none", () => {
    const { labels } = completing("font", "style = @1");
    expect(labels).not.toContain("italic");
    expect(labels).not.toContain("oblique");
  });

  test("method", () => {
    expect(completing("ease", "method = @1").labels).toEqual(
      expect.arrayContaining(["cubic-bezier", "linear", "steps"]),
    );
  });

  test("font_weight", () => {
    expect(completing("font", "font_weight = @1").labels).toEqual(
      expect.arrayContaining(["normal", "bold", "100", "400", "700", "900"]),
    );
  });

  test.each(["font_weight = @1", "font_weight =@1", 'font_weight = "@1', 'font_weight = "@1"', 'font_weight = "7@1"'])(
    "a weight accepted at `%s` is one quoted word",
    (line) => {
      expect(accepted(line, "700")).toBe('  font_weight = "700"');
    },
  );
});
