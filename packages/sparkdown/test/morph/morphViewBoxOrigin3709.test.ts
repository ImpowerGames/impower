import { describe, expect, test } from "vitest";
import { bakeMorphArtifact } from "../../src/morph/bake";
import { buildMorphRecipe } from "../../src/morph/recipe";
import { renderMorphAt } from "../../src/morph/render";
import { parse, type Node } from "../../src/txml/txml";
import { bakedDiagnostics } from "./bakedDiagnostics";

type Element = Exclude<Node, string | null>;

const parseRoot = (svg: string): Element => {
  const doc = parse(svg);
  const list = Array.isArray(doc) ? doc : [doc];
  const root = list.find((node): node is Element => Boolean(node && typeof node === "object" && node.tagName === "svg"));
  if (!root) throw new Error("Expected root <svg> element");
  return root;
};

const childSvgs = (root: Element): Element[] =>
  root.children.filter((node): node is Element => Boolean(node && typeof node === "object" && node.tagName === "svg"));

const dogEarRecipe = () =>
  buildMorphRecipe(
    "ear_breathe",
    {
      method: "match",
      keyframes: {
        from: { fold: { state: "up" } },
        "50%": { fold: { state: "down" } },
        to: { fold: { state: "up" } },
      },
    },
  )!;

const dogEarSvg = (viewBox: string, preserveAspectRatio?: string) => {
  const par = preserveAspectRatio ? ` preserveAspectRatio="${preserveAspectRatio}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="177" height="76" viewBox="${viewBox}"${par}>
  <path data-name="flap fold.up default" d="M191.044,118.071L185.864,124.894L173.804,124.903L176.911,119.087Z" fill="#ffffff"/>
  <path data-name="flap fold.down" d="M192.364,118.791L187.184,125.614L175.484,125.263L179.911,121.607Z" fill="#ffffff"/>
</svg>`;
};

describe("morph render with non-zero viewBox origin (#3709)", () => {
  test("positions child part svgs at the viewBox origin and preserves preserveAspectRatio", () => {
    const artifact = bakeMorphArtifact({
      source: dogEarSvg("173.5 117.5 17.7 7.6", "none"),
      selection: {},
      recipes: [dogEarRecipe()],
      key: "dog-ear",
    });
    expect(artifact.status).toBe("live");
    expect(bakedDiagnostics(artifact).filter((d) => d.severity === "error")).toEqual([]);

    const root = parseRoot(renderMorphAt(artifact, 0.5));
    expect(root.attributes["viewBox"]).toBe("173.5 117.5 17.7 7.6");
    expect(root.attributes["preserveAspectRatio"]).toBe("none");

    const parts = childSvgs(root);
    expect(parts.length).toBeGreaterThan(0);
    for (const part of parts) {
      expect(part.attributes["x"]).toBe("173.5");
      expect(part.attributes["y"]).toBe("117.5");
      expect(part.attributes["width"]).toBe("100%");
      expect(part.attributes["height"]).toBe("100%");
    }
  });

  test("handles comma-separated and negative viewBox origins", () => {
    const artifact = bakeMorphArtifact({
      source: dogEarSvg("-12.5, -4.25, 17.7, 7.6"),
      selection: {},
      recipes: [dogEarRecipe()],
      key: "neg-origin",
    });
    expect(artifact.status).toBe("live");

    const root = parseRoot(renderMorphAt(artifact, 0.5));
    expect(root.attributes["preserveAspectRatio"]).toBeUndefined();

    const parts = childSvgs(root);
    expect(parts.length).toBeGreaterThan(0);
    for (const part of parts) {
      expect(part.attributes["x"]).toBe("-12.5");
      expect(part.attributes["y"]).toBe("-4.25");
    }
  });
});
