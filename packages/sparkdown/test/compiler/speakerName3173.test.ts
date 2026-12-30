import { describe, expect, test } from "vitest";
import { compileScript } from "../program/programHarness";
import { coded, reportText } from "../reportText";

const NO_END = coded("unclosed-scene");

function found(text: string) {
  const { program } = compileScript(text);
  const lines = text.split("\n");
  return Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => {
      const { start, end } = d.range;
      return {
        line: start.line,
        word: start.line === end.line ? lines[start.line]!.slice(start.character, end.character) : "",
        message: reportText(d),
        code: d.code,
        severity: d.severity,
      };
    })
    .filter((d) => !d.message.startsWith(NO_END));
}

const CHARACTERS = `define character.mia {
  name = "MIA"
}

define character.sam {
  name = "SAM"
}
`;

const layout = (speaker: string) => `
replace layout exchange {
  frame {
    content.line #kind=dialogue #speaker=${speaker} {
      text
    }
    content.line #kind=dialogue #variant=right {
      text
    }
  }
}

scene start
  MIA [left]: Hello.
  SAM [right]: Hi.
end
`;

describe("a #speaker value names a defined character (I-3173)", () => {
  test("an unmatched #speaker value is warned on its value", () => {
    const text = `${CHARACTERS}${layout("left")}`;
    expect(found(text)).toEqual([
      {
        line: text.split("\n").findIndex((l) => l.includes("#speaker=left")),
        word: "left",
        message: coded("speaker-name", { name: "left" }),
        code: "speaker-name",
        severity: 2,
      },
    ]);
  });

  test("a #speaker value naming a defined character reports nothing", () => {
    expect(found(`${CHARACTERS}${layout("mia")}`)).toEqual([]);
  });

  test("a project with no characters warns on any #speaker value", () => {
    const text = layout("mia").replace(/\n  MIA \[left\]: Hello\.\n  SAM \[right\]: Hi\./, "\n  Hello.");
    expect(found(text).map((d) => [d.word, d.message])).toEqual([["mia", coded("speaker-name", { name: "mia" })]]);
  });
});
