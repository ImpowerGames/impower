import { describe, expect, test } from "vitest";
import { hasFiniteHideMotion, presenceLooks } from "../../src/game/core/utils/presenceStyleBlocks";
import { compileUI } from "./harness/uiTestHarness";

const QUIET = { show: false, hide: false, resize: false, arrivalResize: false };

const looks = (source: string, layout: string) => {
  const { program } = compileUI(`${source}
scene start
  Hello.
end
`);
  return presenceLooks(program.sparkle, program.context?.["style"] as Record<string, unknown>, { layout });
};

describe("motion written for a part inside a layout's style (#3607)", () => {
  test("the continue mark's own motion is not motion of the box that holds it", () => {
    expect(looks("", "textbox")).toMatchObject(QUIET);
    expect(looks(`override style.textbox {
  (>> continuemark) {
    (@show) { transition = "width 0.4s" }
    (@hide) { transition = "width 0.4s" }
  }
}`, "textbox")).toMatchObject(QUIET);
  });

  test("the motion of any other part is motion of the box", () => {
    expect(looks(`override style.textbox {
  (>> body, >> continuemark) {
    (@show) { transition = "width 0.4s" }
  }
}`, "textbox")).toMatchObject({ show: true, resize: true });
    expect(looks("", "chat")).toMatchObject({ show: true, hide: true });
  });

  test("motion written for a part that a layout does not hold is no motion of it", () => {
    expect(looks("replace layout chat {\n  sheet { text }\n}\n", "chat")).toMatchObject(QUIET);
    expect(looks("replace layout chat {\n  note { text }\n}\n", "chat")).toMatchObject({ hide: true });
  });

  test("motion written for a part of a layout in the slot is motion of the layout around it", () => {
    const styled = `define style.shelf {
  (>> spine) {
    (@hide) { opacity = 0 }
  }
}
layout shelf {
  slot { book }
}
`;
    expect(looks(`${styled}layout book {\n  spine { text }\n}\n`, "shelf")).toMatchObject({ show: false, hide: true });
    expect(looks(`${styled}layout book {\n  cover { text }\n}\n`, "shelf")).toMatchObject(QUIET);
  });

  const HIDES = { opacity: 0, transition: "opacity 0.4s" };
  test.each<[string, Record<string, Record<string, unknown>>, boolean]>([
    ["the element's own style", { mark: { "@hide": HIDES } }, true],
    ["a block for it in a holder's style", { box: { ">> mark": { "@hide": HIDES } } }, true],
    ["a block for it under a state of the holder", { box: { "@hovered": { "> mark": { "@hide": HIDES } } } }, true],
    ["a block for every element of a holder", { box: { ">> *": { "@hide": HIDES } } }, true],
    ["a block for another element of a holder", { box: { ">> other": { "@hide": HIDES } } }, false],
    ["a holder's own block", { box: { "@hide": HIDES } }, false],
    ["a block of another element beside its own transition", { mark: { transition: "opacity 0.4s" }, box: { ">> other": { "@hide": { opacity: 0 } } } }, false],
    ["a transition in its own style and a block in a holder's", { mark: { transition: "opacity 0.4s" }, box: { ">> mark": { "@hide": { opacity: 0 } } } }, true],
    ["a block beside one that turns the transition off", { mark: { transition: "opacity 0.4s", "@hide": { transition: "none" } }, box: { ">> mark": { "@hide": { opacity: 0 } } } }, false],
    ["a transition for it that waits for a game-wide state", { mark: { "@hide": { opacity: 0 } }, box: { "@showing(quiet) >> mark": { transition: "opacity 0.4s" } } }, false],
    ["a holder's transition and a block without one", { box: { transition: "opacity 0.4s", ">> mark": { "@hide": { opacity: 0 } } } }, false],
  ])("a leaving motion is found from %s: %#", (_name, styles, moves) => {
    expect(hasFiniteHideMotion(styles, ["mark"], ["box"])).toBe(moves);
  });

  test("two styles that share one object are each read by their own name", () => {
    const fade = { "@hide": HIDES };
    const styles = { mark: fade, note: fade };
    expect(hasFiniteHideMotion(styles, ["mark"])).toBe(true);
    expect(hasFiniteHideMotion(styles, ["note"])).toBe(true);
  });
});
