// @vitest-environment node
import { DEFAULT_DESCRIPTION_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_DESCRIPTION_DEFINITIONS";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { describe, expect, it, vi } from "vitest";
import { type TextEdit } from "vscode-languageserver";
import { TextDocument } from "vscode-languageserver-textdocument";
import { compileProject, complete } from "./completionHarness";
import { coded, reportText } from "../../../sparkdown/test/reportText";

vi.setConfig({ testTimeout: 60_000 });

const MODES = ["nonstrict", "strict", "nocheck"];

const config = {
  definitions: {
    optionals: DEFAULT_OPTIONAL_DEFINITIONS,
    schemas: DEFAULT_SCHEMA_DEFINITIONS,
    descriptions: DEFAULT_DESCRIPTION_DEFINITIONS,
  },
};

const program = compileProject("---\ntitle: Foo\n---\n");

const script = (field: string) => `---\ntitle: Foo\n${field}\nauthor: Bar\n---\n\nscene start\n  Hi.\nend\n`;

const at = (source: string, trigger?: string) =>
  complete(source.replace("|", "@0"), { program, config, trigger });

const accepted = (field: string, label: string) => {
  const source = script(field);
  const item = at(source).items.find((i) => i.label === label);
  const document = TextDocument.create("file:///main.sd", "sparkdown", 1, source.replace("|", ""));
  return item && TextDocument.applyEdits(document, [item.textEdit as TextEdit]);
};

const reportedModes = (text: string) => {
  const uri = "file:///proj/main.sd";
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const compiled = compiler.compile({ textDocument: { uri } } as never).program;
  return (compiled.diagnostics?.[uri] ?? [])
    .filter((d) => d.code === "unknown-typecheck-mode")
    .map((d) => (reportText(d)));
};

describe("completion of a front matter typecheck value (I-663)", () => {
  it.each([
    ["after the colon", "typecheck:|", ":"],
    ["after the colon and a space", "typecheck: |", " "],
    ["over a typed letter", "typecheck: s|", undefined],
    ["on a whole word", "typecheck: strict|", undefined],
    ["on an indented line under the field", "typecheck:\n  |", undefined],
    ["over a letter on an indented line under the field", "typecheck:\n  s|", undefined],
    ["before a comment", "typecheck: | -- why", undefined],
  ])("offers the three modes %s", (_, field, trigger) => {
    expect(at(script(field), trigger).labels).toEqual(MODES);
  });

  it.each([["Typecheck: |"], ["TYPECHECK: s|"]])("offers the three modes under a keyword in another case at %j", (field) => {
    expect(at(script(field)).labels).toEqual(MODES);
  });

  it.each([["typecheck"], ["Typecheck"], ["TYPECHECK"]])("offers no second typecheck field beside %s", (keyword) => {
    for (const field of [`${keyword}: strict\n|\n`, `${keyword}: strict\nc|`]) {
      const labels = at(script(field)).labels;
      expect(labels).toContain("credit");
      expect(labels).not.toContain("typecheck");
    }
  });

  it("offers the modes while the front matter is still open", () => {
    expect(at("---\ntypecheck: |").labels).toEqual(MODES);
    expect(at("---\ntypecheck: s|").labels).toEqual(MODES);
  });

  it("describes each mode in its own words", () => {
    const documentation = at(script("typecheck: |")).items.map((i) => (i.documentation as { value: string } | undefined)?.value);
    expect(documentation[0]).toContain("certainly wrong");
    expect(documentation[1]).toContain("every mismatch");
    expect(documentation[2]).toContain("Checks nothing");
  });

  it.each([
    ["typecheck:|", "typecheck: strict"],
    ["typecheck: |", "typecheck: strict"],
    ["typecheck: s|", "typecheck: strict"],
    ["typecheck: |nocheck", "typecheck: strict"],
    ["typecheck: no|check", "typecheck: strict"],
    ["typecheck: no|check -- why", "typecheck: strict -- why"],
    ["typecheck:\n  s|", "typecheck:\n  strict"],
  ])("writes the accepted mode after the colon at %j", (field, written) => {
    expect(accepted(field, "strict")).toBe(script(written));
  });

  it("offers the values the compiler accepts and names in its warning", () => {
    const labels = at(script("typecheck: |")).labels;
    expect(labels).toHaveLength(3);
    for (const label of labels) {
      expect(reportedModes(script(`typecheck: ${label}`))).toEqual([]);
    }
    expect(reportedModes(script("typecheck: bogus"))).toEqual([
      coded("unknown-typecheck-mode", { mode: "\"bogus\"", modes: labels.map((label) => `"${label}"`).join(", ") }),
    ]);
  });

  it.each([
    ["title: |"],
    ["credit: s|"],
    ["typecheck: strict |"],
    ["typecheck: strict -- s|"],
    ["typecheck: strict\n  |"],
  ])("offers no mode at %j", (field) => {
    const labels = at(script(field)).labels;
    for (const mode of MODES) expect(labels).not.toContain(mode);
  });

  it("still offers field names on the blank line after the field", () => {
    const labels = at(script("typecheck: strict\n|\n")).labels;
    expect(labels).toContain("credit");
    expect(labels).not.toContain("strict");
  });
});
