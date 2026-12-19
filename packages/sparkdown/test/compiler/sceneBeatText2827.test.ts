import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { File } from "../../src/compiler/types/programTypes";
import { programLocator } from "../../src/compiler/workspace/programLocator";

const URI = "file://proj/main.sd";

const script = (text: string): File => ({
  uri: URI,
  type: "script",
  name: "main",
  ext: "sd",
  text,
  version: 1,
  languageId: "sparkdown",
});

const asset = (type: string, name: string, ext: string): File => ({
  uri: `file://proj/${name}.${ext}`,
  type,
  name,
  ext,
  src: `/file:/proj/${name}.${ext}?v=1`,
});

const SOURCE = `store mood = "calm"

scene start
  [[show backdrop room]]
  ((play music theme))
  The harbour lights come on.
  Hi there. [[show portrait bunny]]

  {mood}
  BUNNY:
    Hello.
  if mood == "calm" then
    The water is still.
  end
  -> next
end

scene next
  [[show backdrop room]]
end
`;

const EDGES = `scene start
  \`[[show backdrop room]]\`
  \`((play music theme))\`
  \`\` \` [[show backdrop room]] \`\`
  text:
    [[show backdrop room]]
  [[show portrait bunny]]
  & local t = { text = "hi" }
  choose
    * Start [only] after # first # second
      Took it.
    * Simple choice.
      Simple body.
  end
end
`;

const compile = (source = SOURCE) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      script(source),
      asset("image", "room", "png"),
      asset("image", "bunny", "png"),
      asset("audio", "theme", "mp3"),
    ],
  });
  return compiler.compile({ textDocument: { uri: URI } }).program;
};

describe("the scene table lists every beat that shows text (#2827)", () => {
  const rowsOf = (source: string) => {
    const program = compile(source);
    const locator = programLocator(program);
    return (flow: string) =>
      program.sceneAssets![flow]!.beats.map((beat) => ({
        line: source.split("\n")[locator.locationOf(beat.address)!.startLine]!.trim(),
        text: beat.text ?? false,
        loads: Boolean(beat.image || beat.audio),
        scoped: Boolean(beat.scope),
      }));
  };
  const rows = rowsOf(SOURCE);

  it("marks a line that shows text, whether or not it names an asset, and leaves a line of only directives unmarked", () => {
    expect(rows("start")).toEqual([
      { line: "[[show backdrop room]]", text: false, loads: true, scoped: false },
      { line: "((play music theme))", text: false, loads: true, scoped: false },
      { line: "The harbour lights come on.", text: true, loads: false, scoped: false },
      { line: "Hi there. [[show portrait bunny]]", text: true, loads: true, scoped: false },
      { line: "{mood}", text: true, loads: false, scoped: false },
      { line: "Hello.", text: true, loads: false, scoped: false },
      { line: "The water is still.", text: true, loads: false, scoped: true },
    ]);
  });

  it("lists a scene that shows no text with its directive beats alone", () => {
    expect(rows("next")).toEqual([
      { line: "[[show backdrop room]]", text: false, loads: true, scoped: false },
    ]);
  });

  it("reads the display call's text and parts, so raw text and tagged choices show text and a speaker or table named text does not", () => {
    expect(
      rowsOf(EDGES)("start").map(({ line, text, loads }) => ({ line, text, loads })),
    ).toEqual([
      { line: "`[[show backdrop room]]`", text: true, loads: false },
      { line: "`((play music theme))`", text: true, loads: false },
      { line: "`` ` [[show backdrop room]] ``", text: true, loads: false },
      { line: "[[show backdrop room]]", text: false, loads: true },
      { line: "[[show portrait bunny]]", text: false, loads: true },
      { line: "* Start [only] after # first # second", text: true, loads: false },
      { line: "Took it.", text: true, loads: false },
      { line: "* Simple choice.", text: true, loads: false },
      { line: "Simple body.", text: true, loads: false },
    ]);
  });
});
