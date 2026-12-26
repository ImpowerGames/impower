import { describe, expect, it } from "vitest";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { createSparkdownParser } from "@impower/sparkdown/src/compiler/syntax";
import {
  REDUNDANT_DECLARE_CODE,
  UNKNOWN_PROPERTY_CODE,
} from "@impower/sparkdown/src/compiler/types";

const { SCRIPT_SAMPLES } =
  await import("../../src/modules/spark-editor/components/settings/scriptSamples");

const MAIN_URI = "file://sample/main.sd";
const PROPERTY_CODES: unknown[] = [UNKNOWN_PROPERTY_CODE, REDUNDANT_DECLARE_CODE];
const lineOf = (text: string, offset: number) =>
  text.slice(0, offset).split("\n").length;

interface Reported {
  severity?: number;
  code?: unknown;
  message: unknown;
  range?: { start: { line: number } };
}

const reported = (text: string, keep: (diagnostic: Reported) => boolean) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS },
    files: [
      {
        uri: MAIN_URI,
        type: "script",
        name: "main",
        ext: "sd",
        text,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as never);
  const program = compiler.compile({ textDocument: { uri: MAIN_URI } })
    .program as { diagnostics?: Record<string, Reported[]> };
  return Object.values(program.diagnostics ?? {})
    .flat()
    .filter(keep)
    .map(
      (diagnostic) =>
        `${(diagnostic.range?.start.line ?? -1) + 1}: ${JSON.stringify(diagnostic.message)}`,
    );
};

describe("the Script editor samples", () => {
  it.each(SCRIPT_SAMPLES.map((sample) => [sample.value, sample.text] as const))(
    "%s parses with no invalid or illegal node",
    (_value, text) => {
      const tree = createSparkdownParser(MAIN_URI).parse(text);
      const invalid: string[] = [];
      tree.iterate({
        enter: (node) => {
          if (/Invalid|Illegal/.test(node.name)) {
            invalid.push(`${node.name} on line ${lineOf(text, node.from)}`);
          }
        },
      });
      expect(invalid).toEqual([]);
    },
  );

  it.each(SCRIPT_SAMPLES.map((sample) => [sample.value, sample.text] as const))(
    "%s compiles with no error diagnostics",
    (_value, text) => {
      expect(reported(text, ({ severity }) => severity === 1)).toEqual([]);
    },
  );

  it.each(SCRIPT_SAMPLES.map((sample) => [sample.value, sample.text] as const))(
    "%s sets no property its kind lacks and declares none twice (I-4322)",
    (_value, text) => {
      expect(reported(text, ({ code }) => PROPERTY_CODES.includes(code))).toEqual([]);
    },
  );
});
