import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { File } from "../../src/compiler/types/File";
import { programLocator } from "../../src/compiler/utils/programLocator";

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

const compile = () => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      script(SOURCE),
      asset("image", "room", "png"),
      asset("image", "bunny", "png"),
      asset("audio", "theme", "mp3"),
    ],
  });
  return compiler.compile({ textDocument: { uri: URI } }).program;
};

describe("the scene table lists every beat that shows text (#2827)", () => {
  const program = compile();
  const locator = programLocator(program);
  const rows = (flow: string) =>
    program.sceneAssets![flow]!.beats.map((beat) => ({
      line: SOURCE.split("\n")[locator.locationOf(beat.address)!.startLine]!.trim(),
      text: beat.text ?? false,
      loads: Boolean(beat.image || beat.audio),
      scoped: Boolean(beat.scope),
    }));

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
});
