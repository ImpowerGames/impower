import { expect, test } from "vitest";

test("passes and leaves a rejection behind", () => {
  void Promise.reject(new Error("left behind on purpose"));
  expect(1).toBe(1);
});
