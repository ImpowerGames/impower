import { describe, expect, test } from "vitest";
import type { Plain } from "../corpus/caseFormat";
import { OVER_TYPESCRIPT_VM } from "../vmUnderTest";
import { lines, memoryStory } from "./memoryRecordingHarness";

const READ = 64;

const DEEPER = 70;

const STORY = lines(
  "function nest(level, deepest)",
  "  return level == deepest and { depth = level } or { depth = level, inner = nest(level + 1, deepest) }",
  "end",
  "",
  "function rows(level, deepest)",
  "  return level == deepest and { level } or { level, rows(level + 1, deepest) }",
  "end",
  "",
  "function nested()",
  `  return nest(1, ${DEEPER})`,
  "end",
  "",
  "function listed()",
  `  return rows(1, ${DEEPER})`,
  "end",
);

const returned = (name: string, context: Parameters<typeof memoryStory>[1]): Plain => {
  const record = memoryStory(STORY, context).perform({ op: "call", name, args: [] });
  if (!record.ok) {
    throw new Error(`The call of ${name} failed.`);
  }
  return record.values[0] as Plain;
};

describe("a table copied out of the VM is read as deep as the VM reads (I-3037)", () => {
  test("a table nested deeper than the VM reads is copied down to the depth the VM reads", (context) => {
    let held = returned("nested", context) as { depth: number; inner?: unknown };

    for (let level = 1; level < READ; level += 1) {
      expect(held.depth).toBe(level);
      held = held.inner as typeof held;
    }

    expect(held.depth).toBe(READ);
    expect("inner" in held).toBe(OVER_TYPESCRIPT_VM);
  });

  test("a list nested deeper than the VM reads is copied down to the depth the VM reads", (context) => {
    let held = returned("listed", context) as [number, unknown?];

    for (let level = 1; level < READ; level += 1) {
      expect(held[0]).toBe(level);
      held = held[1] as typeof held;
    }

    expect(held[0]).toBe(READ);
    expect(held[1] === null).toBe(!OVER_TYPESCRIPT_VM);
  });
});
