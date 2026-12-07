import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "inmemory:///main.sd";

const portraitWrites = (line: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: `scene start\n  ${line}\n  done\nend\n`,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return (program.sceneAssets?.["start"]?.beats ?? [])
    .flatMap((beat) => beat.writes ?? [])
    .filter((write) => write.image?.includes("mia"));
};

describe("the scene asset capture reads a cue's directives once, on the beat that plays them (#3195)", () => {
  test.each([
    ["in the cue's name", "MIA [[show portrait mia]]: First. > Second. >"],
    ["before the cue", "[[show portrait mia]] MIA: First. > Second. >"],
  ])("a directive %s is one write across the line's beats", (_label, line) => {
    expect(portraitWrites(line)).toHaveLength(1);
  });
});
