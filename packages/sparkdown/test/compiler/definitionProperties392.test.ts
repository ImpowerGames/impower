import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const MAIN = "inmemory:///main.sd";

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program;
};

const problems = (text: string): string[] =>
  Object.values(compile(text).diagnostics ?? {})
    .flat()
    .map((d: any) => (typeof d.message === "string" ? d.message : d.message.value));

describe("a property its type does not declare", () => {
  test("warns on a built-in configuration", () => {
    expect(problems(`define config.assets {\n  predict_distanse = 10\n}\n`)).toEqual([
      "Cannot add property `predict_distanse` to config `assets`.\nDid you mean `predict_distance`?\nWrite `declare predict_distanse` to add it on purpose.",
    ]);
  });

  test("warns inside a nested block", () => {
    expect(problems(`define animation.fade {\n  timing {\n    durration = 1\n  }\n}\n`)).toHaveLength(1);
  });

  test("`declare` adds it on purpose", () => {
    expect(problems(`define character.villain {\n  name = "V"\n  declare lair = "Volcano"\n}\n`)).toEqual([]);
  });
});
