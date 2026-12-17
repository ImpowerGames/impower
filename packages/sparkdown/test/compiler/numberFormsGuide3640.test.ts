import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { compileScript } from "../program/programHarness";
import { GUIDE_DIR, guideExamples } from "./guideExamples";

const CHAPTER = "AnimationTheme.md";

const tableRows = () => {
  const lines = readFileSync(join(GUIDE_DIR, CHAPTER), "utf8").split(/\r?\n/);
  const start = lines.indexOf("### Writing a number");
  const rows: { example: string; reads: string }[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("#")) break;
    const cells = line.split("|").map((cell) => cell.trim());
    const example = /^`([^`]+)`$/.exec(cells[2] ?? "")?.[1];
    if (example) rows.push({ example, reads: cells[3]! });
  }
  return rows;
};

const compile = (body: string) => {
  const { program } = compileScript(`${body}\n\nscene start\n  The end.\nend\n`);
  const messages = Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => (typeof d.message === "string" ? d.message : d.message.value));
  return { animation: (program.context as any)?.animation, messages };
};

const expected = (reads: string): number => {
  if (reads.startsWith("positive infinity")) return Infinity;
  if (reads === "not a number") return NaN;
  return Number(/^`([^`]+)`$/.exec(reads)![1]);
};

describe("the guide's number forms for a config define value (I-3640)", () => {
  const rows = tableRows();

  test("lists every form", () => {
    expect(rows.map((row) => row.example.split(" = ")[1])).toEqual(["3", "Infinity", "NaN", "math.huge", "math.pi", "0.25 * 3"]);
  });

  test.each(rows)("$example reads as $reads", ({ example, reads }) => {
    const { animation, messages } = compile(`define animation.sample {\n  timing {\n    ${example}\n  }\n}`);
    expect(messages).toEqual([]);
    const [key] = example.split(" = ");
    expect(animation?.sample?.timing?.[key!]).toBe(expected(reads));
  });

  test("the section's example compiles to the numbers it shows", () => {
    const example = guideExamples(CHAPTER).find((e) => e.code.includes("animation.flicker"))!;
    const { animation, messages } = compile(example.code);
    expect(messages).toEqual([]);
    expect(animation?.flicker?.timing?.duration).toBe(0.75);
    expect(animation?.flicker?.timing?.iterations).toBe(Infinity);
  });
});
