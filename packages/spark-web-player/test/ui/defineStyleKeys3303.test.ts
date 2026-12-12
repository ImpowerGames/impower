import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { getStyleContent } from "@impower/spark-dom/src/utils/getStyleContent";

const MAIN = "file:///proj/main.sd";

const BREAKPOINTS = { sm: 640 };

const KEYS = [
  "> text",
  "@hovered",
  "& >> :where(#data-ui-handler)",
  "@hovered @before, @focused @before",
  "@screen_size(sm)",
  "@theme(dark)",
];

const compiledStyle = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: MAIN, name: "main", type: "script", ext: "sd", text: `${text}\nscene start\n  Hi.\nend\n`, languageId: "sparkdown", version: 1 },
    ] as never,
  });
  const program = compiler.compile({ textDocument: { uri: MAIN } }).program!;
  const errors = Object.values(program.diagnostics ?? {})
    .flat()
    .filter((d) => d.severity === 1);
  expect(errors).toEqual([]);
  return program.styles?.["card"] as Record<string, unknown>;
};

const css = (style: Record<string, unknown>) =>
  getStyleContent({ card: style }, { breakpoints: BREAKPOINTS, theme: new Set<string>() });

const keywordStyle = (key: string) => `style card {\n  ${key} { opacity = 0.5 }\n}\n`;

const defineStyle = (key: string) => `define style.card {\n  (${key}) { opacity = "0.5" }\n}\n`;

describe("a parenthesised key in `define style.NAME` writes the CSS its header writes in a style block (I-3303)", () => {
  for (const key of KEYS) {
    it(`(${key})`, () => {
      const keyword = compiledStyle(keywordStyle(key));
      const define = compiledStyle(defineStyle(key));
      expect(define).toEqual(keyword);
      const written = css(define);
      expect(written).toContain("0.5");
      expect(written).toEqual(css(keyword));
      const element = document.createElement("style");
      element.textContent = written;
      document.head.replaceChildren(element);
      expect(element.sheet?.cssRules.length).toBeGreaterThan(0);
    });
  }

  it("every key in one define writes the CSS the same keys write in one style block", () => {
    const keyword = compiledStyle(`style card {\n${KEYS.map((key) => `  ${key} { opacity = 0.5 }`).join("\n")}\n}\n`);
    const define = compiledStyle(`define style.card {\n${KEYS.map((key) => `  (${key}) { opacity = "0.5" }`).join("\n")}\n}\n`);
    expect(css(define)).toEqual(css(keyword));
  });
});
