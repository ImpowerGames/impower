import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { Define } from "@impower/sparkdown/src/vm";
import { describe, expect, test, vi } from "vitest";
import { createSynthDefinitionResolver } from "../src/synth/createSynthDefinitionResolver";
import { vmBackendUnderTest } from "@impower/sparkdown/test/vmUnderTest";

const DEFINES: Define[] = [
  { type: null, name: "synth", within: [], levels: [{ volume: 0.5, shape: "sine" }] },
  { type: "synth", name: "wood", within: ["synth"], levels: [{ volume: 0.3 }, { volume: 0.5, shape: "sine" }] },
  { type: "synth", name: "bell", within: ["synth"], levels: [{ volume: 0.8 }, { volume: 0.3 }] },
];

const playing = () => {
  const program = {
    defineBindings: new Map([
      ["$synth_wood", { kind: "synth", name: "wood" }],
      ["$synth_bell", { kind: "synth", name: "bell", parent: "wood" }],
    ]),
  } as unknown as SparkProgram;
  const defines = vi.fn(() => DEFINES);
  const game = {
    program,
    context: { synth: { $default: { volume: 0.5, shape: "sine" } } },
    vm: { defines },
  } as unknown as Game;
  return { program, defines, resolve: createSynthDefinitionResolver(() => game, vmBackendUnderTest) };
};

describe("the synth definition resolver over a playing game", () => {
  test("reads a define by its binding's name and parent", () => {
    const { program, resolve } = playing();
    expect(resolve(program, "$synth_bell")).toMatchObject({ volume: 0.8, $name: "bell", $type: "synth" });
    expect(resolve(program, "$synth_wood")).toMatchObject({ volume: 0.3, shape: "sine", $name: "wood" });
  });

  test("reads the story as it stands for each lookup", () => {
    const { program, defines, resolve } = playing();
    expect(resolve(program, "$synth_wood")).toMatchObject({ volume: 0.3 });
    defines.mockReturnValue([
      DEFINES[0]!,
      { ...DEFINES[1]!, levels: [{ volume: 0.6 }, { volume: 0.5, shape: "sine" }] },
      DEFINES[2]!,
    ]);
    expect(resolve(program, "$synth_wood")).toMatchObject({ volume: 0.6 });
    expect(defines).toHaveBeenCalledTimes(2);
  });
});
