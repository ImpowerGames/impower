import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";

describe("Format Document spaces a header's block comments", () => {
  test.each([
    ["define style.banner {\n  color = \"red\"\n}\n", "define style.banner {\n  color = \"red\"\n}\n"],
    ["define animation.fade {\n}\n", "define animation.fade {\n}\n"],
    ["define theme.t {\n}\n", "define theme.t {\n}\n"],
    ["define morph.m {\n}\n", "define morph.m {\n}\n"],
    ["layout   --[[c]]  hud {\n}\n", "layout --[[c]] hud {\n}\n"],
    ["screen   --[[c]]  scr {\n}\n", "screen --[[c]] scr {\n}\n"],
    ["component   --[[c]]  card {\n}\n", "component --[[c]] card {\n}\n"],
    ["define   --[[c]]  Person {\n  name = \"a\"\n}\n", "define --[[c]] Person {\n  name = \"a\"\n}\n"],
    ["export type function   --[[c]]  Keys<T>(t) return t end\n", "export type function --[[c]] Keys<T>(t) return t end\n"],
  ])("%j formats to one space on each side of the comment", (source, expected) => {
    expect(formatSource(source)).toBe(expected);
  });
});
