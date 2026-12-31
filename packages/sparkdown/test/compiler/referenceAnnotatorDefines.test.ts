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
  const uri = "file:///refdef.sd";
  reg.set({
    textDocument: { uri, text: source, version: 1, languageId: "sparkdown" },
  });
  const annotations = reg.annotations(uri);
  if (!annotations) throw new Error("no annotations");
  const out: Ref[] = [];
  const cur = annotations.references.iter();
  while (cur.value) {
    const v = (cur.value as any).type ?? {};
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

const find = (refs: Ref[], text: string, declaration?: string) =>
  refs.find(
    (r) =>
      r.text === text && (declaration == null || r.declaration === declaration),
  );

describe("ReferenceAnnotator · defines (D2)", () => {
  test("OOP define: name, parent, properties, character-name value", () => {
    const refs = collectReferences(`define character.raffles {
  name = "RAFFLES"
  color = "teal"
}
`);
    const name = find(refs, "raffles", "define_variable_name");
    expect(name?.symbolIds).toContain("character.raffles");
    expect(name?.kind).toBe("write");
    expect(name?.linkable).toBe(true);

    const parent = find(refs, "character", "define_type_name");
    expect(parent?.symbolIds).toContain("character");

    const prop = find(refs, "name", "property");
    expect(prop?.symbolIds).toContain("character.raffles.name");
    expect(prop?.kind).toBe("write");

    const colorProp = find(refs, "color", "property");
    expect(colorProp?.symbolIds).toContain("character.raffles.color");

    const charName = find(refs, "RAFFLES", "speakername");
    expect(charName?.symbolIds).toContain("character.?.name=RAFFLES");
  });

  test("dialogue cue resolves to the define name (shared symbolId)", () => {
    const refs = collectReferences(`define character.hero {
  name = "HERO"
}
hero: Hi.
`);
    const decl = find(refs, "hero", "define_variable_name");
    expect(decl?.symbolIds).toContain("character.hero");
    const cueReads = refs.filter((r) => r.text === "hero" && r.kind === "read");
    expect(cueReads.some((r) => r.symbolIds?.includes("character.hero"))).toBe(
      true,
    );
  });

  test("root define (no parent): name is the type", () => {
    const refs = collectReferences(`define animation {
  duration = 1
}
`);
    const typeName = find(refs, "animation", "define_type_name");
    expect(typeName?.symbolIds).toContain("animation");
    const prop = find(refs, "duration", "property");
    expect(prop?.symbolIds).toContain("animation.$default.duration");
  });

  test("style: name, property, interdependent layer ids", () => {
    const refs = collectReferences(`define style.my_button {
  background_color = "blue"
  (hovered) {
    color = "red"
  }
}
`);
    const name = find(refs, "my_button", "define_variable_name");
    expect(name?.symbolIds).toContain("style.my_button");

    const bg = find(refs, "background_color", "property");
    expect(bg?.symbolIds).toContain("style.my_button.background_color");
    expect(bg?.interdependentIds).toContain("layer.background_color");

    const hovered = find(refs, "hovered", "property");
    expect(hovered?.symbolIds).toContain("style.my_button.hovered");

    const nested = find(refs, "color", "property");
    expect(nested?.symbolIds).toContain("style.my_button.hovered.color");
  });

  test("layout: layer names emit layer ids + interdependent style ids", () => {
    const refs = collectReferences(`layout title_screen {
  playfield {
    backdrop {
      image = "bg"
    }
  }
}
`);
    const layoutName = find(refs, "title_screen", "define_variable_name");
    expect(layoutName?.symbolIds).toContain("layout.title_screen");

    const backdrop = find(refs, "backdrop", "property");
    expect(backdrop?.symbolIds).toContain("layer.backdrop");
    expect(backdrop?.symbolIds).toContain(
      "layout.title_screen.playfield.backdrop",
    );
    expect(backdrop?.interdependentIds).toContain("style.backdrop");
  });

  test("layout layer interdependency links to a same-named style block", () => {
    const refs = collectReferences(`layout s {
  backdrop {
    image = "bg"
  }
}
define style.s {
  (>> backdrop) {
    background_color = "black"
  }
}
`);
    const layer = find(refs, "backdrop", "property");
    expect(layer?.interdependentIds).toContain("style.backdrop");
    const styleName = find(refs, "backdrop", "define_variable_name");
    expect(styleName?.symbolIds).toContain("style.backdrop");
  });

  test.each(["layout", "component"])("replace %s: a block inside it is a property of the named target", (kind) => {
    const refs = collectReferences(`replace ${kind} hud {
  backdrop {
    image = "bg"
  }
}
`);
    expect(find(refs, "backdrop", "property")?.symbolIds).toContain(`${kind}.hud.backdrop`);
  });

  test("animation: $extends parent is a read-ref to the same type", () => {
    const refs = collectReferences(`define animation.pan_right as animation {
  target = layer.self
  keyframes {
    {
      background_position = "right"
    }
  }
}
`);
    const name = find(refs, "pan_right", "define_variable_name");
    expect(name?.symbolIds).toContain("animation.pan_right");

    const ext = refs.find(
      (r) => r.text === "animation" && r.kind === "read",
    );
    expect(ext?.symbolIds).toContain("animation.animation");

    const tgt = find(refs, "target", "property");
    expect(tgt?.symbolIds).toContain("animation.pan_right.target");
  });
});
