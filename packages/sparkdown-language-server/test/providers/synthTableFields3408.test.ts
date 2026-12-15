// @vitest-environment node
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { beforeAll, describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { compileProject, complete } from "./completionHarness";

const MAIN = "file:///proj/main.sd";
const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } } as any;

const CHIME = [
  "define chime as synth with",
  "  arpeggio = { on = true, rate = 40, steps = { { tone = 0 }, { tone = 4, shape = \"sine\" } } }",
  "end",
  "",
].join("\n");

let program: SparkProgram;

const labels = (source: string) => complete(source, { program, config }).labels;

const hoverAt = async (word: string, text = CHIME) => {
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri: MAIN, text, version: 1, languageId: "sparkdown" } });
  const hover = await getHover(
    documents.get(MAIN),
    documents.tree(MAIN),
    documents.annotations(MAIN),
    program,
    config,
    { line: 1, character: text.split("\n")[1]!.indexOf(word) + 1 },
  );
  return (hover?.contents as { value: string } | undefined)?.value ?? "";
};

describe("synth define table values offer their nested fields (#3408)", { timeout: 60000 }, () => {
  beforeAll(() => {
    program = compileProject(CHIME);
  }, 300000);

  it("completes the arpeggio sub-table's fields", () => {
    const result = labels("define chime as synth with\n  arpeggio = { st@1 }\nend\n");
    expect(result).toEqual(expect.arrayContaining(["steps", "rate", "direction", "glide"]));
    expect(result).not.toContain("envelope");
  });

  it("completes between braces with nothing typed yet", () => {
    expect(labels("define chime as synth with\n  arpeggio = {@1}\nend\n")).toEqual(
      expect.arrayContaining(["steps", "rate"]),
    );
    expect(labels("define chime as synth with\n  arpeggio = { steps = { {@1} } }\nend\n")).toEqual(
      expect.arrayContaining(["tone", "level", "phase", "shape"]),
    );
  });

  it("completes a step record's fields inside arpeggio.steps", () => {
    const result = labels("define chime as synth with\n  arpeggio = { steps = { { t@1 } } }\nend\n");
    expect(result).toEqual(expect.arrayContaining(["tone", "level", "phase", "shape"]));
    expect(result).not.toContain("rate");
  });

  it("completes a step record's remaining fields beside a written shape", () => {
    const result = labels("define chime as synth with\n  arpeggio = { steps = { { shape = \"sine\", @1 } } }\nend\n");
    expect(result).toEqual(expect.arrayContaining(["tone", "level", "phase"]));
    expect(result).not.toContain("shape");
  });

  it("describes a sub-table field and a list-record field on hover", async () => {
    expect(await hoverAt("arpeggio")).toContain("**arpeggio**");
    expect(await hoverAt("rate")).toContain("**arpeggio.rate**");
    expect(await hoverAt("steps")).toContain("**arpeggio.steps**");
    expect(await hoverAt("tone")).toContain("**arpeggio.steps[].tone**");
    expect(await hoverAt("shape")).toContain("**arpeggio.steps[].shape**");
  });

  it("keeps completing inside a table whose closing brace is not written yet", () => {
    const result = labels("define chime as synth with\n  arpeggio = { steps = { { tone = 0, l@1\nend\n");
    expect(result).toEqual(expect.arrayContaining(["level", "phase", "shape"]));
    expect(result).not.toContain("tone");
  });

  it("keeps completing in an unclosed table at the end of the file", () => {
    expect(labels("define chime as synth with\n  arpeggio = { st@1")).toEqual(expect.arrayContaining(["steps", "rate"]));
    expect(labels("define chime as synth with\n  arpeggio = { steps = { { t@1")).toEqual(
      expect.arrayContaining(["tone", "level", "phase", "shape"]),
    );
  });

  it("reads past comments in a table and offers nothing inside one", () => {
    const afterComment = labels("define chime as synth with\n  arpeggio = {\n    rate = 40, -- Hz\n    s@1\n  }\nend\n");
    expect(afterComment).toEqual(expect.arrayContaining(["steps", "glide"]));
    expect(afterComment).not.toContain("rate");
    expect(afterComment).not.toContain("envelope");
    expect(labels("define chime as synth with\n  arpeggio = { --[[ note ]] s@1 }\nend\n")).toContain("steps");
    expect(labels("define chime as synth with\n  arpeggio = { rate = 4, -- st@1 }\nend\n")).not.toContain("steps");
    expect(labels("define chime as synth with\n  arpeggio = {\n    --[[ a\n b ]]\n    st@1\n  }\nend\n")).toContain("steps");
  });

  it("offers nothing on any line of a block comment in a table", () => {
    for (const source of [
      "define chime as synth with\n  arpeggio = {\n    --[[\n      st@1\n    ]]\n  }\nend\n",
      "define chime as synth with\n  arpeggio = {\n    --[=[\n  st@1\n]=]\n  }\nend\n",
      "define chime as synth with\n  arpeggio = {\n    --[[\n      st@1",
    ]) {
      expect(labels(source)).toEqual([]);
    }
  });

  it("offers nothing inside a string and reads past strings before the entry", () => {
    for (const source of [
      "define chime as synth with\n  arpeggio = { direction = [[\n st@1\n]] }\nend\n",
      "define chime as synth with\n  arpeggio = { direction = [[\n st@1",
      "define chime as synth with\n  arpeggio = { direction = \"st@1\" }\nend\n",
      "define chime as synth with\n  arpeggio = { \"st@1\" }\nend\n",
    ]) {
      expect(labels(source)).toEqual([]);
    }
    expect(labels("define chime as synth with\n  arpeggio = { direction = \"a, -- b\", st@1 }\nend\n")).toContain("steps");
    expect(labels("define chime as synth with\n  arpeggio = { direction = [[x]], st@1 }\nend\n")).toContain("steps");
  });

  it("offers nothing inside a positional long string", () => {
    for (const source of [
      "define chime as synth with\n  arpeggio = { [[\n    st@1\n  ]] }\nend\n",
      "define chime as synth with\n  arpeggio = { [=[st@1]=] }\nend\n",
      "define chime as synth with\n  arpeggio = { [[\n    st@1",
    ]) {
      expect(labels(source)).toEqual([]);
    }
  });

  it("reads a key whose = follows a comment", async () => {
    expect(labels("define chime as synth with\n  arpeggio = {\n    steps --[[ note ]] = { { t@1 } }\n  }\nend\n")).toEqual(
      expect.arrayContaining(["tone", "level", "phase", "shape"]),
    );
    expect(labels("define chime as synth with\n  arpeggio = {\n    rate --[[ note ]] = 40,\n    st@1\n  }\nend\n")).not.toContain("rate");
    const text = "define chime as synth with\n  arpeggio = { rate --[[ note ]] = 40 }\nend\n";
    expect(await hoverAt("rate", text)).toContain("**arpeggio.rate**");
  });

  it("never offers a define's top-level fields inside a table value", () => {
    for (const source of [
      "define chime as synth with\n  arpeggio = {\n    rate = 40\n    st@1\n  }\nend\n",
      "define chime as synth with\n  arpeggio = {\n    direction =\n      u@1\n  }\nend\n",
      "define chime as synth with\n  arpeggio = {\n    unknown = {\n      st@1\n    }\n  }\nend\n",
      "define chime as synth with\n  shape = {\n    st@1\n  }\nend\n",
    ]) {
      const result = labels(source);
      expect(result).not.toContain("envelope");
      expect(result).not.toContain("steps");
    }
    expect(labels("define chime as synth with\n  env@1\nend\n")).toContain("envelope");
  });

  it("resolves fields under a block written without =", async () => {
    const block = "define chime as synth with\n  vibrato {\n    shape = \"sine\"\n  }\nend\n";
    expect(await hoverAt("vibrato", block)).toContain("**vibrato**");
    const documents = new SparkdownDocumentRegistry(["references"]);
    documents.set({ textDocument: { uri: MAIN, text: block, version: 1, languageId: "sparkdown" } });
    const hover = await getHover(documents.get(MAIN), documents.tree(MAIN), documents.annotations(MAIN), program, config, {
      line: 2,
      character: 6,
    });
    expect((hover?.contents as { value: string } | undefined)?.value ?? "").toContain("**vibrato.shape**");
    expect(labels("define chime as synth with\n  envelope {\n    points = { { t@1 } }\n  }\nend\n")).toEqual(
      expect.arrayContaining(["time", "level"]),
    );
  });

  it("offers nothing in a key position inside another define kind's table", () => {
    expect(labels("define interpreter as config with\n  directives = {\n    ti@1\n  }\nend\n")).toEqual([]);
  });

  it("describes no field a synth does not have", async () => {
    const text = "define chime as synth with\n  arpeggio = { step = { { pitch = 0 } } }\nend\n";
    expect(await hoverAt("arpeggio", text)).toContain("**arpeggio**");
    expect(await hoverAt("step", text)).toBe("");
    expect(await hoverAt("pitch", text)).toBe("");
  });

  it("offers no synth fields in a define of another kind", async () => {
    expect(labels("define bag with\n  arpeggio = { @1 }\nend\n")).not.toContain("steps");
    expect(await hoverAt("rate", "define bag with\n  arpeggio = { rate = 1 }\nend\n")).toBe("");
  });
});
