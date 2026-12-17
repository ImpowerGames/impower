import { describe, expect, test } from "vitest";
import { compileScript } from "../program/programHarness";

const PHONE = `layout phone {
  thread {
    stream {
      template.dialogue.bubble { text }
    }
  }
}
`;

const SCENE = "\nscene start\n  [[open phone]]\n  RAFFLES: slight problem\nend\n";

function compile(text: string) {
  const { program } = compileScript(text);
  const messages = Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => (typeof d.message === "string" ? d.message : d.message.value))
    .filter((m) => !m.startsWith("Scene is missing its closing"));
  return { program, messages };
}

const streamScript = (pause: string) =>
  `define RAFFLES as character with\n  name = "RAFFLES"\nend\n\n${PHONE}\ndefine stream.phone {\n  advance = "auto"\n  pause = ${pause}\n}\n${SCENE}`;

describe("a numeric string in a string-typed define property", () => {
  test.each(['"0"', '"1"'])("define stream.phone { pause = %s } keeps pause a string", (pause) => {
    const { program, messages } = compile(streamScript(pause));
    expect(messages).toEqual([]);
    expect((program.context as any)?.stream?.phone?.pause).toBe(JSON.parse(pause));
  });

  test("a number property still reads a quoted number as a number", () => {
    const text = `define framing.close {\n  zoom = "2"\n}\n\nscene start\n  The end.\nend\n`;
    const { program, messages } = compile(text);
    expect(messages).toEqual([]);
    expect((program.context as any)?.framing?.close?.zoom).toBe(2);
  });
});
