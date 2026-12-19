import { describe, expect, test } from "vitest";
import { compileScript } from "../program/programHarness";

const SCENE = "\nscene start\n  Hi.\nend\n";

function compileWithErrors(source: string) {
  const full = `${source}${SCENE}`;
  const { program } = compileScript(full);
  const lines = full.split("\n");
  const errors = Object.values(program.diagnostics ?? {})
    .flat()
    .filter((d) => d.severity === 1)
    .map((d) => ({
      line: d.range.start.line,
      start: d.range.start.character,
      end: d.range.end.character,
      message: typeof d.message === "string" ? d.message : d.message.value,
      text: (lines[d.range.start.line] ?? "").slice(
        d.range.start.character,
        d.range.end.character,
      ),
    }));
  return { program, errors };
}

describe("typewriter tilde_effect and colon_effect validation", () => {
  test("reports an error on the value of tilde_effect when no such texteffect exists", () => {
    const { errors } = compileWithErrors(`
define typewriter.robot {
  tilde_effect = "wobbel"
}
`);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.text).toBe('"wobbel"');
    expect(errors[0]!.message).toMatch(/wobbel/i);
  });

  test("reports an error on the value of colon_effect when no such texteffect exists", () => {
    const { errors } = compileWithErrors(`
define typewriter.robot {
  colon_effect = "missing_fx"
}
`);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.text).toBe('"missing_fx"');
    expect(errors[0]!.message).toMatch(/missing_fx/i);
  });

  test("accepts built-in and author-defined texteffect names on typewriter", () => {
    const { errors } = compileWithErrors(`
define texteffect.wobble {
  keyframes {
    { rotate = "-6deg" }
    { rotate = "6deg" }
  }
  timing {
    duration = 0.6
    iterations = "infinite"
  }
}

define typewriter.robot {
  tilde_effect = "wavy"
  colon_effect = "wobble"
}
`);
    expect(errors).toEqual([]);
  });
});
