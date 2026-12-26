import { describe, expect, it } from "vitest";
import { type ImageInstruction } from "../../../../src/game/core/types/Instruction";
import { picturesInOrder } from "../../../../src/game/core/utils/picturesInOrder";

const show = (name: string): ImageInstruction => ({ control: "show", assets: [name] });

const named = (...line: Parameters<typeof picturesInOrder>) =>
  picturesInOrder(...line).map(([target, event]) => `${target} ${event.assets?.join("+")}`);

describe("a line's picture directives in order (#4101)", () => {
  it("takes the events of a target named more than once one by one", () => {
    expect(
      named({
        image: { portrait: [show("a"), show("b")], backdrop: [show("hall")] },
        imageOrder: ["portrait", "backdrop", "portrait"],
      }),
    ).toEqual(["portrait a", "backdrop hall", "portrait b"]);
  });

  it("puts the events the order does not name last, target by target", () => {
    expect(
      named({
        image: { portrait: [show("a"), show("b")], backdrop: [show("hall")], prop: [show("cup")] },
        imageOrder: ["prop", "portrait"],
      }),
    ).toEqual(["prop cup", "portrait a", "portrait b", "backdrop hall"]);
    expect(named({ image: { portrait: [show("a")] } })).toEqual(["portrait a"]);
  });

  it("skips a name with no event left", () => {
    expect(
      named({ image: { portrait: [show("a")] }, imageOrder: ["backdrop", "portrait", "portrait"] }),
    ).toEqual(["portrait a"]);
    expect(named({ imageOrder: ["portrait"] })).toEqual([]);
  });
});
