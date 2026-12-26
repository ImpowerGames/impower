import { chromium } from "playwright";
import { expect, it, vi } from "vitest";
import { inChromium } from "./geometryHarness";

const launch = vi.spyOn(chromium, "launch");

it("starts one browser before the first test, so no test's own limit pays for the start", async () => {
  expect(launch).toHaveBeenCalledTimes(1);
  await inChromium("<p>one</p>", { width: 430 }, () => document.body.textContent);
  await inChromium("<p>two</p>", { width: 430 }, () => document.body.textContent);
  expect(launch).toHaveBeenCalledTimes(1);
});

it("gives every call a page of its own and closes it", async () => {
  const visit = () => {
    const seen = [document.body.textContent, innerWidth, navigator.maxTouchPoints > 0, "left" in window];
    Object.assign(window, { left: true });
    return seen;
  };
  expect(await inChromium("<p>one</p>", { width: 430, touch: true }, visit)).toEqual(["one", 430, true, false]);
  expect(await inChromium("<p>two</p>", { width: 1440 }, visit)).toEqual(["two", 1440, false, false]);
  const browser = await launch.mock.results[0]!.value;
  expect(browser.contexts()).toEqual([]);
});

it("closes the page when the reading fails", async () => {
  await expect(
    inChromium("<p>one</p>", { width: 430 }, () => {
      throw new Error("no such element");
    }),
  ).rejects.toThrow("no such element");
  const browser = await launch.mock.results[0]!.value;
  expect(browser.contexts()).toEqual([]);
});
