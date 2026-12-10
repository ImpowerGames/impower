import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { CSS_ALIASES } from "../../../sparkle-style-transformer/src/constants/CSS_ALIASES";
import { STYLE_ALIASES } from "../../../sparkle-style-transformer/src/constants/STYLE_ALIASES";
import { STYLE_TRANSFORMERS } from "../../../sparkle-style-transformer/src/constants/STYLE_TRANSFORMERS";

const diagnose = (source: string): string[] => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: "inmemory:///main.sd",
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });
  const result = compiler.compile({ textDocument: { uri: "inmemory:///main.sd" } });
  return Object.values(result.program.diagnostics ?? {}).flatMap((list) =>
    (list as { message: unknown }[]).map((d) =>
      typeof d.message === "string" ? d.message : ((d.message as { value?: string })?.value ?? ""),
    ),
  );
};

const unrecognized = (prop: string) =>
  diagnose(`layout hud {\n  column #${prop}=1 {\n    text "Score"\n  }\n}\n`).filter((m) =>
    m.includes("Unrecognized prop"),
  );

const underscore = (name: string) => name.replaceAll("-", "_");

const hyphenated = (names: string[]) => [...new Set(names.filter((name) => name.includes("-")))];

describe("the unknown-prop check accepts the underscore spelling of every known prop (#3302)", () => {
  test.each(hyphenated(Object.keys(STYLE_TRANSFORMERS)))("STYLE_TRANSFORMERS %s", (name) => {
    expect(unrecognized(underscore(name))).toEqual([]);
  });

  test.each(hyphenated(Object.keys(STYLE_ALIASES)))("STYLE_ALIASES %s", (name) => {
    expect(unrecognized(underscore(name))).toEqual([]);
  });

  test.each(hyphenated(Object.keys(CSS_ALIASES)))("CSS_ALIASES %s", (name) => {
    expect(unrecognized(underscore(name))).toEqual([]);
  });

  test.each(["data_role", "aria_label", "data_score_value"])("attribute %s", (name) => {
    expect(unrecognized(name)).toEqual([]);
  });

  test("a misspelled underscore prop still warns", () => {
    expect(unrecognized("child_gapp")).toHaveLength(1);
  });

  test("a reserved attribute warns in its underscore spelling as in its hyphen spelling", () => {
    expect(unrecognized("data-ui-handler")).toHaveLength(1);
    expect(unrecognized("data_ui_handler")).toHaveLength(1);
  });
});
