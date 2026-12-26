import { describe, expect, test } from "vitest";
import { editAndReparse, type Edit, insertEdit, insertEditAt } from "./incremental";

const ROWS = 1200;
const TYPED_BOUND = 200;

const rows = (row: (i: number) => string) => Array.from({ length: ROWS }, (_, i) => row(i)).join("\n");

const stories = (indent: string) => rows((i) => `${indent}Line number ${i}.`);
const locals = (indent: string) => rows((i) => `${indent}local v${i} = ${i}`);

const FUNCTION = `function f()\n${locals("  ")}\nend\n\nAfter.\n`;
const IF = `if x then\n${stories("  ")}\nend\n\nAfter.\n`;

const BLOCKS: [string, string, (i: number) => string][] = [
  ["a function", FUNCTION, (i) => `v${i} = ${i}`],
  ["an `if`", IF, (i) => `Line number ${i}`],
  ["a loop", `while x do\n${stories("  ")}\nend\n\nAfter.\n`, (i) => `Line number ${i}`],
  ["a `choose` clause", `choose\n  + [Go]\n    Gone.\nthen\n${stories("  ")}\nend\n\nAfter.\n`, (i) => `Line number ${i}`],
  ["a `define`", `define t.x {\n${rows((i) => `  v${i} = ${i},`)}\n}\n\nAfter.\n`, (i) => `v${i} = ${i}`],
  [
    "a loop in an `if` in a function",
    `function f()\n  if a then\n    for i = 1, 3 do\n${locals("      ")}\n    end\n  end\nend\n\nAfter.\n`,
    (i) => `v${i} = ${i}`,
  ],
  ["an unclosed `if`", `if x then\n${stories("  ")}\n`, (i) => `Line number ${i}`],
  ["an unclosed block comment", `/*\n${stories("")}\n`, (i) => `Line number ${i}`],
];

function reread(text: string, edit: Edit) {
  const { reparsed, identical, diff, newText } = editAndReparse(text, edit);
  expect(identical, diff).toBe(true);
  expect(reparsed).not.toBeNull();
  return { ...reparsed!, newText };
}

describe("the text an edit inside a long block reads again (I-4326)", () => {
  test.each(BLOCKS)("a digit typed in %s of over 1,000 lines reads a few lines", (_name, text, row) => {
    for (const i of [103, ROWS / 2, ROWS - 100]) {
      const { from, to } = reread(text, insertEdit(text, row(i), "1"));
      expect(to - from).toBeLessThan(TYPED_BOUND);
    }
  });

  test("an unclosed `if` typed in a scene reads to where the `if` ends", () => {
    const text = `scene s\n${stories("  ")}\nend\n\nscene t\n  Hello.\nend\n`;
    const edit = insertEditAt(text, "  Line number 10.", 0, "  if x then\n");
    const { from, to, newText } = reread(text, edit);
    expect(from).toBeLessThanOrEqual(edit.from);
    expect(to).toBeGreaterThan(newText.indexOf(`Line number ${ROWS - 1}.`));
  });

  test("an `end` typed early in a block reads to where the block ended", () => {
    const { to, newText } = reread(IF, insertEditAt(IF, "  Line number 10.", 0, "end\n"));
    expect(to).toBeGreaterThan(newText.indexOf(`Line number ${ROWS - 1}.`));
  });

  test("an unclosed `/*` typed in a script reads to the script's end", () => {
    const text = `${stories("")}\n`;
    const { to, newText } = reread(text, insertEditAt(text, "Line number 10.", 0, "/*\n"));
    expect(to).toBe(newText.length);
  });
});
