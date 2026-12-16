import { describe, expect, it } from "vitest";
import { renderPreview } from "./helpers/renderPreview";

const choiceLine = (text: string) => {
  const r = renderPreview(`scene start\n  choose\n    + ${text}\n      done\n  end\nend\n`);
  return r.lines.find((line) => line.text.includes("Go"))!;
};

describe("a centered span in choice text", () => {
  it.each([
    ["choice text", "Go ^far away^"],
    ["a suppression", "Go [^far away^] now"],
    ["the text after a suppression", "Go [x] ^far away^"],
    ["choice text around an interpolation", "Go ^far {x} away^"],
  ])("is centered in the screenplay preview in %s, as on a display line", (_where, text) => {
    expect(choiceLine(text).html).toContain("text-align: center");
  });

  it.each([
    ["without one", "Go far away"],
    ["with an unclosed caret", "Go ^far away"],
    ["whose closer follows an interpolation read as a unit, which the span's scan cannot follow", "Go ^far {#{{{{1}}}}} away^"],
  ])("leaves choice text %s uncentered", (_what, text) => {
    expect(choiceLine(text).html).not.toContain("text-align: center");
  });
});
