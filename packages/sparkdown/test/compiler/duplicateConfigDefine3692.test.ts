import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, reportText } from "../reportText";

const URI = "file:///main.sd";

const errorsOf = (text: string): string[] => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: `${text}scene start\n  Hi.\nend\n`,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  return (program.diagnostics?.[URI] ?? [])
    .filter((d) => d.severity === 1)
    .map((d) => (reportText(d)));
};

const again = (kind: string, name: string, line: number): string =>
  coded("redefinition", { definition: `${kind} \`${name}\``, line, form: `override ${kind}.${name} { … }` });

const CONFIG_KINDS = ["animation", "theme", "framing", "texteffect"];

describe("duplicate config defines (#3692)", () => {
  test.each(CONFIG_KINDS)(
    "two %s defines of the same name report the duplicate as a define with KIND.NAME and earlier line",
    (kind) => {
      expect(
        errorsOf(`define ${kind}.card {\n}\n\ndefine ${kind}.card {\n}\n\n`),
      ).toEqual([
        again(kind, "card", 1),
      ]);
    },
  );

  test("two morph defines of the same name report the duplicate as a define with morph.card and earlier line", () => {
    expect(
      errorsOf(`define morph.card {\n}\n\ndefine morph.card {\n}\n\n`),
    ).toContain(
      again("morph", "card", 1),
    );
  });

  test("two variable-bearing style defines of the same name report the duplicate as a define with style.span and earlier line", () => {
    expect(
      errorsOf(
        `store x = 1\ndefine style.span {\n  opacity = x\n}\n\ndefine style.span {\n  opacity = x\n}\n\n`,
      ),
    ).toEqual([
      again("style", "span", 2),
    ]);
  });

  test("underscores in the define name are preserved in KIND.NAME", () => {
    expect(
      errorsOf(`define animation.card_flip {\n}\n\ndefine animation.card_flip {\n}\n\n`),
    ).toEqual([
      again("animation", "card_flip", 1),
    ]);
  });
});
