import { expect, test } from "vitest";
import { ResizeAhead } from "../../src/app/morph/resizeAhead";

const at = (height: number) => ({ width: 400, height });

test("a box that keeps growing is expected to grow by the same amount again", () => {
  const ahead = new ResizeAhead();
  ahead.see(at(100), 0);
  expect(ahead.growth(0)).toBeUndefined();
  ahead.see(at(120), 0.016);
  expect(ahead.growth(0.016)!.x).toBe(1);
  expect(120 * ahead.growth(0.016)!.y).toBeCloseTo(140, 9);
  expect(ahead.growth(0.032)).toBeUndefined();
});

test("a change long after the last one predicts nothing", () => {
  const ahead = new ResizeAhead();
  ahead.see(at(100), 0);
  ahead.see(at(120), 5);
  expect(ahead.growth(5)).toBeUndefined();
});

test("a box rests after two frames without a change", () => {
  const ahead = new ResizeAhead();
  expect(ahead.rested).toBe(true);
  ahead.see(at(100), 0);
  ahead.see(at(120), 0.016);
  expect(ahead.rested).toBe(false);
  ahead.frame(0.016);
  ahead.frame(0.032);
  expect(ahead.rested).toBe(false);
  ahead.frame(0.048);
  expect(ahead.rested).toBe(true);
});
