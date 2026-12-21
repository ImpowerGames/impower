import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const URI = "inmemory:///main.sd";

function compile(source: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

describe("built-in pop texteffect (#3245)", () => {
  test("pop is defined in builtins with finite iterations, 0.2 s duration, and only scale and opacity", () => {
    const program = compile("scene start\n  <pop>Hi</pop>\nend\n");
    const diagnostics = (program.diagnostics?.[URI] ?? []).filter(
      (d: any) => d.severity === 1 || d.severity === 2,
    );
    expect(diagnostics).toEqual([]);

    const pop = (program.context as any)?.texteffect?.pop;
    expect(pop).toBeDefined();
    expect(pop.$type).toBe("texteffect");
    expect(pop.$name).toBe("pop");
    expect(typeof pop.timing.iterations).toBe("number");
    expect(Number.isFinite(pop.timing.iterations)).toBe(true);
    expect(pop.timing.iterations).toBe(1);
    expect(pop.timing.duration).toBe(0.2);

    expect(pop.keyframes.length).toBeGreaterThanOrEqual(3);
    const allowedKeys = new Set(["scale", "opacity", "offset", "easing"]);
    for (const kf of pop.keyframes) {
      for (const key of Object.keys(kf)) {
        expect(allowedKeys.has(key)).toBe(true);
      }
      expect(Array.isArray(kf.scale)).toBe(true);
      expect(kf.scale).toHaveLength(2);
      expect(typeof kf.opacity).toBe("number");
    }

    const first = pop.keyframes[0]!;
    const last = pop.keyframes[pop.keyframes.length - 1]!;
    const middle = pop.keyframes.slice(1, -1);
    expect(first.scale).toEqual([0, 0]);
    expect(first.opacity).toBe(0);
    expect(middle.some((kf: any) => kf.scale[0] > 1 && kf.scale[1] > 1)).toBe(true);
    expect(last.scale).toEqual([1, 1]);
    expect(last.opacity).toBe(1);
  });
});
