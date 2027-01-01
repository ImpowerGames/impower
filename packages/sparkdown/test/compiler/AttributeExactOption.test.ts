import { describe, expect, it } from "vitest";
import {
  buildAttributeVocabulary,
  evaluateAttributeVisibility,
  resolveAttributes,
} from "../../src/attributes";
import { wordedCode } from "../../src/compiler/diagnostics/wordedDiagnostics";

const vocabulary = buildAttributeVocabulary([
  { key: "ear-arm", name: "arm arms.phone.phone_left.phone_close" },
  { key: "away-arm", name: "arm arms.phone_away" },
  { key: "down-arm", name: "arm arms.down default" },
]);

const visible = (attributes: string[]) => {
  const resolved = resolveAttributes(vocabulary, attributes);
  return {
    diagnostics: resolved.diagnostics,
    visible: evaluateAttributeVisibility(vocabulary, resolved.selection).visible,
  };
};

describe("attribute options match exactly", () => {
  it("shows only the phone_away arm for phone_away", () => {
    const result = visible(["arms.phone_away"]);
    expect(result.diagnostics).toEqual([]);
    expect(result.visible).toMatchObject({
      "ear-arm": false,
      "away-arm": true,
      "down-arm": false,
    });
  });

  it("shows the at-ear arm for each option it lists", () => {
    for (const option of ["phone", "phone_left", "phone_close"])
      expect(visible([`arms.${option}`]).visible).toMatchObject({
        "ear-arm": true,
        "away-arm": false,
      });
  });

  it("reports an underscored option the image does not define", () => {
    expect(visible(["arms.phone_awya"]).diagnostics).toContainEqual(
      expect.objectContaining({ report: expect.objectContaining({ code: "unknown-attribute" }) }),
    );
  });

  it("reports a child that narrows a parent to a different underscored option", () => {
    const nested = buildAttributeVocabulary([
      { key: "a", name: "arms.phone" },
      { key: "b", name: "arms.phone_left", parent: "a" },
    ]);
    expect(nested.diagnostics.map((d) => ({ ...d, code: wordedCode(d) }))).toContainEqual(
      expect.objectContaining({ code: "contradictory-inherited-condition" }),
    );
  });
});
