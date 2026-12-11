import { describe, expect, test } from "vitest";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const BOB = 'define character.bob {\n  name = "Bob"\n}\n';

describe("both engines read a define's header and body the same way", () => {
  test.each([
    'define character.alice --[[ starts with a hat ]] {\n  name = "Alice"\n}\n' + BOB,
    'define character.alice -- compatible with v2\n{\n  name = "Alice"\n}\n' + BOB,
    'define character.hero as "play with fire" {\n  name = "Hero"\n}\n' + BOB,
    'define hero as "--" with\n  name = "Hero"\nend\n' + BOB,
    "define Lamp with --[[c]] data = { 1, 2 }\n  lit = false\nend\n" + BOB,
    'define hero as true with a = { 1 }\n  name = "Hero"\nend\n' + BOB,
    "define as tone with a = { 1 }\n  pitch = 1\nend\n" + BOB,
    'define as companion\n  name = "Hero"\n' + BOB,
    'define as\n{\n  name = "Hero"\n}\n' + BOB,
    "define 123\n{\n  x = 1\n}\n" + BOB,
    "define X as with f() return 1 end end\n",
    "define X typewriter with f() return 1 end end\n",
    "define Lamp { toggle()\nself.lit = not self.lit\nend }\n" + BOB,
    "define Lamp { toggle()\n  self.lit = not self.lit\n  end }\n" + BOB,
    "scene start\n  if true then define a{ a end\n  Hi.\nend\n",
    "scene start\n  if true then define {{ end\n  Hi.\nend\n",
    "scene start\n  if true then\n    define as companion\n  end\n  Hi.\nend\n",
  ])("%j", async (source) => {
    const { divergences } = await compareEnginesFull(source);
    expect(divergences, formatDivergences(source, divergences)).toEqual([]);
  });
});
