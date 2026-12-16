import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";

describe("formatter · a define's call lines (I-1454)", () => {
  test("two call lines stay two lines", () => {
    const text = 'define X {\n  print("x")\n  print("y")\n}\nHello.\n';
    expect(formatSource(text)).toBe(text);
  });

  test("a call line after a method stays its own line", () => {
    const text = 'define X {\n  f()\n    x = 1\n  end\n  print("x")\n  y = 2\n}\n';
    expect(formatSource(text)).toBe(text);
  });

  test("a call line before a property stays its own line", () => {
    const text = 'define X {\n  name = "Orion"\n  print("x")\n  t.a = 1\n}\n';
    expect(formatSource(text)).toBe(text);
  });

  test("a call whose arguments go on at the next line keeps the lines after it", () => {
    const formatted = formatSource("define X {\n  print(1,\n    2)\n  y = 2\n}\n");
    expect(formatted.startsWith("define X with\n  print(1,\n"), formatted).toBe(true);
    expect(formatted.endsWith("\n  y = 2\nend\n"), formatted).toBe(true);
  });

  test("an empty method compacts onto one line", () => {
    expect(formatSource("define X {\n  f()\n\n  end\n}\n")).toBe("define X {\n  f() end\n}\n");
    expect(formatSource("define X {\n  f()\n  end\n}\n")).toBe("define X {\n  f() end\n}\n");
  });
});
