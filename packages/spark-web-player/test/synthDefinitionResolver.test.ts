import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import type { Define } from "@impower/sparkdown/src/vm";
import { describe, expect, test, vi } from "vitest";
import { createSynthDefinitionResolver } from "../src/synth/createSynthDefinitionResolver";

const DEFINES: Define[] = [
  { type: null, name: "synth", within: [], levels: [{ volume: 0.5, shape: "sine" }] },
  { type: "synth", name: "wood", within: ["synth"], levels: [{ volume: 0.3 }, { volume: 0.5, shape: "sine" }] },
  { type: "wood", name: "bell", within: ["wood"], levels: [{ volume: 0.8 }, { volume: 0.3 }] },
];

const playing = () => {
  const program = {
    defineBindings: new Map([
      ["wood", { parent: "synth" }],
      ["$wood_bell", { parent: "wood" }],
    ]),
  } as unknown as SparkProgram;
  const defines = vi.fn(() => DEFINES);
  const game = {
    program,
    context: { synth: { $default: { volume: 0.5, shape: "sine" } } },
    vm: { defines },
  } as unknown as Game;
  return { program, defines, resolve: createSynthDefinitionResolver(() => game) };
};

describe("the synth definition resolver over a playing game", () => {
  test("reads a define by its binding's name and parent", () => {
    const { program, resolve } = playing();
    expect(resolve(program, "$wood_bell")).toMatchObject({ volume: 0.8, $name: "bell", $type: "wood" });
    expect(resolve(program, "wood")).toMatchObject({ volume: 0.3, shape: "sine", $name: "wood" });
  });

  test("copies the defines once for the lookups of one inspection", () => {
    const { program, defines, resolve } = playing();
    resolve.inspecting(() => {
      resolve(program, "$wood_bell");
      resolve(program, "wood");
    });
    expect(defines).toHaveBeenCalledTimes(1);
  });

  test("reads the story as it stands for each lookup outside an inspection and for each new inspection", () => {
    const { program, defines, resolve } = playing();
    resolve(program, "wood");
    resolve(program, "wood");
    expect(defines).toHaveBeenCalledTimes(2);
    resolve.inspecting(() => resolve(program, "wood"));
    defines.mockReturnValue([
      DEFINES[0]!,
      { ...DEFINES[1]!, levels: [{ volume: 0.6 }, { volume: 0.5, shape: "sine" }] },
      DEFINES[2]!,
    ]);
    expect(resolve.inspecting(() => resolve(program, "wood"))).toMatchObject({ volume: 0.6 });
    expect(defines).toHaveBeenCalledTimes(4);
  });
});
