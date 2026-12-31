import { describe, expect, test } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";

interface Ref {
  declaration?: string;
  kind?: string;
  symbolIds?: string[];
  interdependentIds?: string[];
  linkable?: boolean;
  text: string;
}

function collectReferences(source: string): Ref[] {
  const reg = new SparkdownDocumentRegistry(["references"]);
  const uri = "file:///nested-define-keys.sd";
  reg.set({
    textDocument: { uri, text: source, version: 1, languageId: "sparkdown" },
  });
  const out: Ref[] = [];
  const cur = reg.annotations(uri).references.iter();
  while (cur.value) {
    const v = cur.value.type;
    out.push({
      declaration: v.declaration,
      kind: v.kind,
      symbolIds: v.symbolIds,
      interdependentIds: v.interdependentIds,
      linkable: v.linkable,
      text: source.slice(cur.from, cur.to),
    });
    cur.next();
  }
  return out;
}

const properties = (refs: Ref[]) =>
  refs
    .filter((r) => r.declaration === "property")
    .map((r) => `${r.text} ${(r.symbolIds ?? []).join(",")} ${(r.interdependentIds ?? []).join(",")}`.trim());

describe("ReferenceAnnotator · nested keys in a define body", () => {
  test("every key of an animation is annotated with its path through the blocks", () => {
    const refs = collectReferences(`define animation.fade {
  timing {
    duration = 1
  }
  keyframes {
    (from) {
      opacity = 0
    }
    (to) {
      opacity = 1
    }
  }
}
`);
    expect(properties(refs)).toEqual([
      "timing animation.fade.timing",
      "duration animation.fade.timing.duration",
      "keyframes animation.fade.keyframes",
      "from animation.fade.keyframes.from",
      "opacity animation.fade.keyframes.from.opacity",
      "to animation.fade.keyframes.to",
      "opacity animation.fade.keyframes.to.opacity",
    ]);
  });

  test("a style's rule keys and the properties inside them carry their layer ids", () => {
    const refs = collectReferences(`override style.card {
  (> text) {
    text_color = "white"
  }
}
`);
    expect(properties(refs)).toEqual([
      "text style.card.text layer.text",
      "text_color style.card.text.text_color layer.text_color",
    ]);
  });

  test("a style's top-level property, state rule and nested property", () => {
    const refs = collectReferences(`define style.box {
  background_color = "blue"
  (hovered) {
    color = "red"
  }
}
`);
    expect(properties(refs)).toEqual([
      "background_color style.box.background_color layer.background_color",
      "hovered style.box.hovered,style.hovered layer.hovered",
      "color style.box.hovered.color layer.color",
    ]);
  });

  test("a parenthesised key is annotated on its name, whatever surrounds it", () => {
    const refs = collectReferences(`override style.card {
  ( from ) { opacity = 0 }
  (@hovered) { color = "red" }
  (.panel) { color = "blue" }
}
`);
    expect(properties(refs)).toEqual([
      "from style.card.from layer.from",
      "opacity style.card.from.opacity layer.opacity",
      "hovered style.card.hovered layer.hovered",
      "color style.card.hovered.color layer.color",
      "panel style.card.panel,style.panel layer.panel",
      "color style.card.panel.color layer.color",
    ]);
  });

  test("keys inside a rule whose key has no name are keyed by the rule's text", () => {
    const refs = collectReferences(`override style.card {
  (> *) {
    position = "absolute"
    (> object) {
      top = 0
    }
  }
  (:last-child) {
    color = "red"
  }
  ["> label"] {
    opacity = 1
  }
}
`);
    expect(properties(refs)).toEqual([
      "position style.card.> *.position layer.position",
      "object style.card.> *.object,style.object layer.object",
      "top style.card.> *.object.top layer.top",
      "color style.card.:last-child.color layer.color",
      "opacity style.card.> label.opacity layer.opacity",
    ]);
  });

  test("a list entry block is keyed by its position in the list", () => {
    const refs = collectReferences(`override animation.pulse {
  keyframes {
    { opacity = 0 }
    { opacity = 1 }
  }
}
`);
    expect(properties(refs)).toEqual([
      "keyframes animation.pulse.keyframes",
      "opacity animation.pulse.keyframes.0.opacity",
      "opacity animation.pulse.keyframes.1.opacity",
    ]);
  });

  test("a define with a parent is reached as KIND.NAME, and so are its keys", () => {
    const refs = collectReferences(`define character.mara as companion {
  name = "MARA"
  stats {
    hp = 1
  }
}
`);
    expect(refs.find((r) => r.text === "mara")?.symbolIds).toEqual(["character.mara"]);
    expect(refs.find((r) => r.text === "companion")?.symbolIds).toEqual(["character.companion"]);
    expect(refs.find((r) => r.text === "companion")?.declaration).toBeUndefined();
    expect(properties(refs)).toEqual([
      "name character.mara.name",
      "stats character.mara.stats",
      "hp character.mara.stats.hp",
    ]);
  });
});
