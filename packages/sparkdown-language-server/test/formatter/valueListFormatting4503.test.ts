import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";

const script = (list: string) => `function f(b, c, x, y)\n${list}\nend\nfunction g()\n  return 4\nend\nscene start\n  Got {f(true)}.\nend\n`;

describe("Format Document after an `if` expression that is a later entry of a value list (I-4503)", () => {
  test.each([
    ["  return 1,\n    if b then 2 else 3"],
    ["  return b, if b then 2 else 3"],
    ["  return b\n  , if b then 2 else 3"],
    ["  return if b then 1 else 2, if c then 2 else 3"],
    ["  return 1,\n    c,\n    x"],
    ["  x, y = 1,\n    if b then 2 else 3"],
    ["  local p, q = 5\n    - 3, if c then 1 else 2"],
  ])("keeps the lines after %j", (list) => {
    const lines = formatSource(script(list)).split("\n");
    const end = list.split("\n").length + 1;
    expect(lines[0]).toBe("function f(b, c, x, y)");
    expect(lines.slice(end)).toEqual(["end", "", "function g()", "  return 4", "end", "", "scene start", "  Got {f(true)}.", "end", ""]);
    const again = lines.join("\n");
    expect(formatSource(again)).toBe(again);
  });

  test.each([
    ["  return 1,\nif b then 2 else 3", "  return 1,\n    if b then 2 else 3"],
    ["  return 1,\n  c,\nx", "  return 1,\n    c,\n    x"],
    ["  return 1, -- it's =\nif b then 2 else 3", "  return 1, -- it's =\n    if b then 2 else 3"],
  ])("indents the lines of a `return`'s list once: %j", (list, formatted) => {
    const once = formatSource(script(list));
    expect(once).toBe(formatSource(script(formatted)));
    expect(once).toContain(`${formatted}\nend\n`);
    expect(formatSource(once)).toBe(once);
  });

  test.each([
    ["  return b , if b then 2 else 3", "  return b, if b then 2 else 3"],
    ["  return b ,if b then 2 else 3", "  return b, if b then 2 else 3"],
    ["  local p = g  'x'  {}", '  local p = g"x"{}'],
  ])("writes %j as %j", (list, formatted) => {
    expect(formatSource(script(list)).split("\n")[1]).toBe(formatted);
  });
});
