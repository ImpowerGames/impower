import { describe, expect, test } from "vitest";
import type { TextInstruction } from "../../src/game/core/types/Instruction";
import type { UIContext } from "../../src/game/modules/ui/media/PictureResolver";
import { textEffectsFor } from "../../src/game/modules/ui/utils/textEffects";

const using = (...names: string[]) => ({ effects: names.map((name) => ({ name })) }) as unknown as TextInstruction;

describe("the text effects a line names", () => {
  const wave = { $type: "texteffect", $name: "wave" };
  const own = { $type: "texteffect", $name: "constructor" };
  const context = { texteffect: { wave, constructor: own } } as unknown as UIContext;

  test("are the ones the project defines, each once", () => {
    const effects = textEffectsFor(context, [using("wave", "missing"), using(), using("wave", "constructor")])!;
    expect(Object.keys(effects)).toEqual(["wave", "constructor"]);
    expect(effects["wave"]).toBe(wave);
    expect(Object.getOwnPropertyDescriptor(effects, "constructor")!.value).toBe(own);
  });

  test("are none for a line that names none the project defines", () => {
    expect(textEffectsFor(context, [using("missing", "toString")])).toBeUndefined();
    expect(textEffectsFor(context, [{} as TextInstruction])).toBeUndefined();
    expect(textEffectsFor(context, null)).toBeUndefined();
  });
});
