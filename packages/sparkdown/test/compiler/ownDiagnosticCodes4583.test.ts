import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const URI = "file:///proj/main.sd";

const SCRIPT = `define style.box {
  |
}
define morph.blink {
  method = "smooth"
}
define layeredimage.ava {
  assets = { base = image.office }
}
override synth.chime {
  volume = 0.2
}
scene start
  First [[ here.
  match 1
  end
  [[ava:happy]]
  Hello {16px} there.
  Hello {1 \`a {} b\`}.
end
`;

const placesOf = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] } as never);
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return (program.diagnostics?.[URI] ?? []).map(({ code, range }) => `${range.start.line} ${code}`);
};

const lineOf = (text: string) => SCRIPT.split("\n").findIndex((line) => line.includes(text));

describe("a published diagnostic has a code of its own (I-4583)", () => {
  const places = placesOf(SCRIPT);

  test.each([
    ["a syntax check", "First [[", "unclosed-directive"],
    ["a statement check", "synth.chime", "amend-target"],
    ["lowering of a define", "  |", "unread-define-line"],
    ["lowering of a statement", "match 1", "alternator-without-options"],
    ["a morph", "smooth", "unknown-morph-value"],
    ["a picture's attributes", "ava:happy", "unknown-attribute"],
    ["Luau's wording from the scan of the script", "16px", "SyntaxError"],
    ["Luau's wording from lowering", "a {} b", "SyntaxError"],
  ])("%s", (_producer, written, code) => {
    expect(places).toContain(`${lineOf(written)} ${code}`);
  });

  test("none has a code that several checks share", () => {
    expect(places.filter((place) => / (validation|lowering)$/.test(place))).toEqual([]);
  });
});
