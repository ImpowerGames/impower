import { describe, expect, test } from "vitest";
import { compileScript } from "../program/programHarness";

function compile(text: string) {
  const { program } = compileScript(text);
  const messages = Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => (typeof d.message === "string" ? d.message : d.message.value))
    .filter((m) => !m.startsWith("Scene is missing its closing"));
  return { program, messages };
}

describe("a numeric string in a string-typed define property", () => {
  test.each(['"0"', '"1"'])("override animation.pulse { timing { easing = %s } } keeps easing a string", (easing) => {
    const { program, messages } = compile(
      `override animation.pulse {\n  timing { easing = ${easing} }\n}\n\nscene start\n  The end.\nend\n`,
    );
    expect(messages).toEqual([]);
    expect((program.context as any)?.animation?.pulse?.timing?.easing).toBe(JSON.parse(easing));
  });

  test("a number property still reads a quoted number as a number", () => {
    const text = `define framing.close {\n  zoom = "2"\n}\n\nscene start\n  The end.\nend\n`;
    const { program, messages } = compile(text);
    expect(messages).toEqual([]);
    expect((program.context as any)?.framing?.close?.zoom).toBe(2);
  });
});
