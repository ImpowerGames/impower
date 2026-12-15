// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { describe, expect, it, vi } from "vitest";
import { complete } from "./completionHarness";

vi.setConfig({ testTimeout: 60_000 });

const MAIN = "file:///proj/main.sd";

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } } as any;

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    ...config,
    files: [{ uri: MAIN, name: "main", type: "script", ext: "sd", text, languageId: "sparkdown", version: 1 }] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program!;
};

const labelsAt = (source: string) => {
  const text = source.replace("|", "");
  return complete(source.replace("|", "@0"), { program: compile(text), config }).items.map((item) => String(item.label));
};

const PRELUDE = `const inner_top = "4px"

function helper()
  const inner_pad = "10px"
end

`;

describe("completion leaves out a const declared inside a function (#3530)", () => {
  for (const kind of ["color", "character"]) {
    it(`define ${kind} value offers the top-level const and not the function-local one`, () => {
      const labels = labelsAt(`${PRELUDE}define ${kind}.x {\n  value = inn|\n}\n`);
      expect(labels).toContain("inner_top");
      expect(labels).not.toContain("inner_pad");
    });
  }

  it("offers a function-local const later inside its own function", () => {
    const labels = labelsAt(`function helper()\n  const inner_pad = "10px"\n  local y = inn|\nend\n`);
    expect(labels).toContain("inner_pad");
  });

  it("does not offer a function-local const in another function", () => {
    const labels = labelsAt(`function helper()\n  const inner_pad = "10px"\nend\n\nfunction other()\n  local y = inn|\nend\n`);
    expect(labels).not.toContain("inner_pad");
  });
});
