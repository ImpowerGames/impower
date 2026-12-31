import { RegExpMatcher } from "@impower/textmate-grammar-tree/src/grammar/classes/RegExpMatcher";
import { classesReadAsOniguruma } from "@impower/textmate-grammar-tree/src/grammar/utils/onigurumaProperties";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import onig from "vscode-oniguruma";
import { beforeAll, describe, expect, test } from "vitest";
import { writeSparkleSelector } from "../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { compareEnginesFull, formatDivergences, vscodeScopeStacksPerChar } from "./scopeEquality";

const { OnigScanner, OnigString, loadWASM } = onig;

const NEW_LETTER = "\u{1e4d0}";
const NEW_DIGIT = "\u{1e4f0}";
const NEW_MARK = "\u{ece}";
const LINE_SEPARATOR = "\u{2028}";
const PARAGRAPH_SEPARATOR = "\u{2029}";

const SAMPLES = [
  "a", "7", "_", "-", ".", " ", "\n", "\t", "名", "é", "\u{301}", "\u{663}", "\u{b2}", "\u{85}", "\u{a0}",
  "\u{1d49c}", "\u{1d7ce}", "\u{1f600}",
  NEW_LETTER, NEW_DIGIT, NEW_MARK, LINE_SEPARATOR, PARAGRAPH_SEPARATOR,
];

const PATTERNS = [
  ".", "\\.", "[.]", "[^.]", "[\\].]", "\\\\?.", ".+", "(?:.)", "(.+$)", "\\s.", "\\s*.", "\\w.", ".\\b", "(?<=a).", "a$", ".+?$", ".^a", "[a^$.]",
  "\\p{L}", "\\P{L}", "\\p{N}", "\\P{N}", "\\p{Mn}", "\\P{Mn}",
  "[\\p{L}]", "[^\\p{L}]", "[\\P{L}]", "[^\\P{L}]", "[_\\p{L}]", "[0-9_\\p{L}-]", "[\\p{L}\\p{N}_-]+", "[\\p{L}\\p{N}\\p{Mn}]+",
  "[^\\s(),@\\p{L}\\p{N}_-]", "(?![0-9_\\p{L}]|[@][0-9_\\p{L}]).", "(?<![0-9\\p{L}]).", "\\w\\p{L}", "\\p{L}\\b", "\\s*\\p{L}",
];

const texts = SAMPLES.flatMap((first) => [first, ...SAMPLES.map((second) => first + second)]);

const onigMatch = (pattern: string, text: string) => {
  const match = new OnigScanner([pattern]).findNextMatchSync(new OnigString(text), 0);
  return !match || match.captureIndices[0]!.start !== 0 ? null : text.slice(0, match.captureIndices[0]!.end);
};

const treeMatch = (pattern: string, text: string) => new RegExpMatcher(pattern, "muy").match(text, 0)?.[0] ?? null;

beforeAll(async () => {
  await loadWASM(readFileSync(createRequire(import.meta.url).resolve("vscode-oniguruma/release/onig.wasm")));
});

describe("`.`, letters, numbers and marks read text as Oniguruma does (I-4562)", () => {
  test.each(PATTERNS)("%s", (pattern) => {
    const lines = texts.filter((text) => !text.slice(0, -1).includes("\n"));
    const readings = lines.map((text) => [text, treeMatch(pattern, text)]);
    expect(readings).toEqual(lines.map((text) => [text, onigMatch(pattern, text)]));
  });

  test.each(["\\p{L}", "[\\p{L}]", "\\p{N}", "\\p{Mn}", "[^\\p{L}\\p{N}]", "."])(
    "%s agrees with Oniguruma at every code point but a carriage return",
    (pattern) => {
      const scanner = new OnigScanner([pattern]);
      const matcher = new RegExpMatcher(pattern, "muy");
      const disagreements: string[] = [];
      for (let cp = 0; cp <= 0x10ffff; cp++) {
        if ((cp >= 0xd800 && cp <= 0xdfff) || cp === 0x0d) continue;
        const text = String.fromCodePoint(cp);
        const read = scanner.findNextMatchSync(new OnigString(text), 0) != null;
        if (read !== (matcher.match(text, 0) != null)) disagreements.push(cp.toString(16));
      }
      expect(disagreements.slice(0, 20)).toEqual([]);
    },
  );

  test("`.` stops at the carriage return that ends a line, in text with and without a line separator", () => {
    expect(treeMatch(".+", "ab\r\n")).toBe("ab");
    expect(treeMatch(".+", `a${LINE_SEPARATOR}b\r\n`)).toBe(`a${LINE_SEPARATOR}b`);
  });

  test("one matcher reads each text by the characters that text holds", () => {
    const matcher = new RegExpMatcher("(\\s*[\\p{L}]+.)", "muy");
    for (const text of ["ab!", `ab${LINE_SEPARATOR}`, "é名!", `a${NEW_LETTER}`, " ab!", `ab${PARAGRAPH_SEPARATOR}`]) {
      expect(matcher.match(text, 0)?.[0] ?? null).toBe(onigMatch("(\\s*[\\p{L}]+.)", text));
    }
  });

});

describe("a pattern outside the grammar reads letters, numbers and marks as Oniguruma does (I-4562)", () => {
  test.each([
    /^\p{L}/u, /^\P{L}/u, /^[\p{L}_]/u, /^[^\p{L}\p{N}]/u, /^[\P{N}]/u, /^[[\]\p{L}]\p{Mn}/u, /^\\?\[?\p{N}/u, /^[\[\\]?\P{Mn}/u,
  ])("%s", (pattern) => {
    const read = classesReadAsOniguruma(pattern);
    const source = pattern.source.slice(1).replace("[[", "[\\[");
    const lines = texts.filter((text) => !text.slice(0, -1).includes("\n"));
    expect(lines.map((text) => [text, read(text).exec(text)?.[0] ?? null])).toEqual(
      lines.map((text) => [text, onigMatch(source, text)]),
    );
  });
});

describe("a pattern reads text with a line separator as it reads other text (I-4562)", () => {
  test.each([
    ["(?<a$b>a)", "muy"],
    ["(?<a$b>(?<c$d>a))", "muy"],
    ["(?<a$b>a)\\k<a$b>?", "muy"],
    ["(?<=(?<a$b>a)?)a", "muy"],
    ["[\\p{L}--[b-z]]", "mvy"],
    ["[[\\p{L}\\p{N}]&&[^b\\d]]", "mvy"],
  ])("%s with the flags %s", (pattern, flags) => {
    const matcher = new RegExpMatcher(pattern, flags);
    expect(matcher.match("a", 0)?.[0]).toBe("a");
    expect(matcher.match(`a${LINE_SEPARATOR}`, 0)?.[0]).toBe("a");
  });

  test.each(["a", `a${LINE_SEPARATOR}`])("a pattern that ends in a lone backslash is reported as invalid in %j", (text) => {
    expect(() => new RegExpMatcher("\\", "muy").match(text, 0)).toThrow("Invalid RegExp");
  });
});

const LINE = (separator: string) =>
  `scene start\n  [[hide portrait]]${separator}[[hide backdrop]] Mia [<]: Hello.\nend\n`;

describe("a line or paragraph separator does not split a speaker line (I-3159)", () => {
  test.each([LINE_SEPARATOR, PARAGRAPH_SEPARATOR])("%j", async (separator) => {
    const source = LINE(separator);
    const { divergences } = await compareEnginesFull(source);
    expect(divergences, formatDivergences(source, divergences)).toEqual([]);
  });
});

const COMPONENT = "entity.name.type.class.view.sd";

const componentsIn = async (source: string) => {
  const scopes = await vscodeScopeStacksPerChar(source);
  return Array.from(source, (_, i) => i)
    .filter((i) => scopes[i]?.includes(COMPONENT))
    .map((i) => source[i])
    .join("");
};

const written = (selector: string) => writeSparkleSelector(selector, { breakpoints: {} } as never);

describe("a Unicode 15 letter or digit is no name in the tree, VS Code or the selector writer (I-2659)", () => {
  test.each([
    `override style.card {\n  (x${NEW_LETTER}y @hovered) { color = "red" }\n}\n`,
    `override style.card {\n  (@supports ${NEW_DIGIT}selector(card)) { color = "red" }\n}\n`,
    `scene ${NEW_LETTER}a\n  Hello.\nend\nfunction f()\n  local x${NEW_LETTER} = 1\nend\n`,
  ])("%j", async (source) => {
    const { divergences } = await compareEnginesFull(source);
    expect(divergences, formatDivergences(source, divergences)).toEqual([]);
  });

  test("the writer names the components VS Code colours", async () => {
    const supports = (word: string) => `@supports ${word}selector(card)`;
    const source = (selector: string) => `override style.card {\n  (${selector}) { color = "red" }\n}\n`;
    expect(await componentsIn(source(supports("a")))).toBe("");
    expect(written(supports("a"))).not.toContain(".card");
    expect(await componentsIn(source(supports(NEW_DIGIT)))).toBe("card");
    expect(written(supports(NEW_DIGIT))).toContain(".card");
    expect(await componentsIn(source("éa"))).toBe("éa");
    expect(written("éa")).toBe(".éa");
    expect(await componentsIn(source(`${NEW_LETTER}a`))).toBe("");
    expect(written(`${NEW_LETTER}a`)).not.toMatch(/^[.]/);
  });
});
