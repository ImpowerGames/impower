import { strippedMarkdown } from "@impower/sparkdown/src/workspace/utils/strippedMarkdown";
import { describe, expect, test } from "vitest";

const lines = (...text: string[]) => text.join("\n");

const NAMES = ["bgnight", "bg_night", "bg_night_sky", "a_b_c", "_hidden", "_my_sound_", "__init__", "my*var", "a*b*c", "**loud**"];

describe("what stands in backticks is shown as it was written (I-4505)", () => {
  test.each(NAMES)("the name %s, on its own and beside paths that hold it", (name) => {
    expect(strippedMarkdown(`The image \`${name}\` is missing`)).toBe(`The image '${name}' is missing`);
    expect(strippedMarkdown(`\`assets/${name}.png\` and \`other/${name}.jpg\` share the name \`${name}\`.`)).toBe(
      `'assets/${name}.png' and 'other/${name}.jpg' share the name '${name}'.`,
    );
  });

  test.each([
    ["a link", "[a](b)"],
    ["an image", "![a](b)"],
    ["a directive", "[[play intro]]"],
    ["a quote", "> said"],
    ["a heading", "# one"],
    ["a list entry", "- one"],
    ["a starred choice", "* one"],
    ["a numbered entry", "1. one"],
    ["a rule", "***"],
    ["a quoted string", "'it's'"],
  ])("%s", (_form, code) => {
    expect(strippedMarkdown(`\`${code}\` is not used here`)).toBe(`'${code}' is not used here`);
    expect(strippedMarkdown(lines("Not read.", `> e.g. \`${code}\``))).toBe(lines("Not read.", `e.g. '${code}'`));
    expect(strippedMarkdown(lines("Write:", "```sparkdown", code, "```", "Then _go_ on."))).toBe(
      lines("Write:", code, "Then go on."),
    );
  });

  test("a block of lines, with and without a language, keeps its indents and blank lines", () => {
    const block = lines("  scene a_b_c", "", "    - `x_y_z`", "  end");
    for (const language of ["", "sparkdown"]) {
      expect(strippedMarkdown(lines(`\`\`\`${language}`, block, "```"))).toBe(block);
    }
  });

  test("a span fenced by two backticks holds a single one", () => {
    expect(strippedMarkdown("Write ``a`b`` or `` `a_b_c` `` here")).toBe("Write 'a`b' or '`a_b_c`' here");
  });

  test("characters that no script types are kept", () => {
    expect(strippedMarkdown("0 `a_b_c` ")).toBe("0 'a_b_c' ");
  });
});

describe("a name in quotes is shown as it was written (I-4505)", () => {
  test.each(NAMES)("%s", (name) => {
    for (const quote of ["'", '"']) {
      const message = `Function ${quote}${name}${quote} is never used; prefix with ${quote}_${quote} to silence`;
      expect(strippedMarkdown(message)).toBe(message);
    }
  });
});

describe("a name that holds a backtick leaves the rest of the message as it was written (I-4505)", () => {
  test.each([
    ["at its end", "Nothing is named `a``, only `b_c_d` and *more*", "Nothing is named `a``, only 'b_c_d' and more"],
    ["inside it", "Nothing is named `a`b_c_d`: write it again", "Nothing is named 'a'b_c_d`: write it again"],
    ["on another line", lines("Cannot find `a", "Use `b_c_d`"), lines("Cannot find `a", "Use 'b_c_d'")],
    ["as an empty name", "Nothing is named `` in `b_c_d`", "Nothing is named `` in 'b_c_d'"],
  ])("%s", (_place, markdown, plain) => {
    expect(strippedMarkdown(markdown)).toBe(plain);
  });
});

describe("markdown outside backticks is stripped", () => {
  test.each([
    ["emphasis", "*a* **b** ***c*** _d_ __e__ ___f___ **_g_** (_h_)", "a b c d e f g (h)"],
    ["emphasis around code", "**`a_b_c`** and _`d_e`_", "'a_b_c' and 'd_e'"],
    ["links and images", "[a `b_c_d`](https://x.y/z) ![e](f.png)", "a 'b_c_d' e"],
    ["headings, quotes and lists", lines("## A", "> b", "- c", "2. d"), lines("A", "b", "c", "d")],
  ])("%s", (_form, markdown, plain) => {
    expect(strippedMarkdown(markdown)).toBe(plain);
  });

  test("an apostrophe opens no quotes, and code in quotes is still code", () => {
    expect(strippedMarkdown("It's *one* of the authors' _names_")).toBe("It's one of the authors' names");
    expect(strippedMarkdown('("see `a_b_c` *here*")')).toBe(`("see 'a_b_c' here")`);
  });

  test("an underscore inside a word is part of the word", () => {
    expect(strippedMarkdown("Type a_b_c is not d_e, nor _this one_")).toBe("Type a_b_c is not d_e, nor this one");
  });
});
