import { describe, expect, test } from "vitest";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { RootElements } from "../../src/game/modules/ui/tree/RootElements";
import type { ElementState } from "../../src/game/modules/ui/types/ElementState";
import { elementParts } from "./harness/elementParts";

function rootsOf(ui: object | undefined = { styles_element_name: "styles", layouts_element_name: "layouts" }) {
  const { tree, add } = elementParts();
  tree.root = undefined;
  const log: unknown[][] = [];
  const now = { context: { config: { ui } } as Record<string, unknown> };
  const roots = new RootElements(
    tree,
    {
      createElement: (parent: Element | null, state: ElementState = {}) => {
        log.push(["create", parent?.id ?? null, state]);
        const el = parent ? add(parent, state.name ?? "") : tree.create(null, "e", "div", "");
        if (!parent) tree.root = el;
        return el;
      },
      updateElementUncounted: (el, state) => void log.push(["update", el.id, state]),
    },
    {
      context: () => now.context as never,
      styleOrigins: () => ({ builtin: { box: { color: "red" } }, authored: { panel: { color: "blue" } } }) as never,
    },
  );
  return { roots, tree, now, log, taken: () => log.splice(0) };
}

const COVER = { position: "absolute", inset: "0" };

describe("the root elements", () => {
  test("the root is made once and covers the screen", () => {
    const { roots, tree, taken } = rootsOf();
    const root = roots.getOrCreateRootElement();
    expect(roots.getOrCreateRootElement()).toBe(root);
    expect(tree.root).toBe(root);
    expect(taken()).toEqual([["create", null, { style: COVER }]]);
    expect(roots.createRootStyle()).toEqual(COVER);
  });

  test("the layouts' element is made once under the root, unseen until it is revealed", () => {
    const { roots, taken } = rootsOf();
    roots.reveal();
    expect(taken()).toEqual([]);
    const layouts = roots.getOrCreateRootLayoutElement();
    expect(roots.getOrCreateRootLayoutElement()).toBe(layouts);
    expect(taken()).toEqual([
      ["create", null, { style: COVER }],
      ["create", "e", { name: "layouts", style: { ...COVER, opacity: "0" } }],
    ]);
    roots.reveal();
    expect(taken()).toEqual([["update", layouts.id, { style: { opacity: "1" } }]]);
  });

  test("the styles' element is made once under the root", () => {
    const { roots, taken } = rootsOf();
    roots.constructStyles({});
    roots.constructStyles({});
    const underRoot = taken().filter(([, parent]) => parent === "e");
    expect(underRoot).toEqual([["create", "e", { name: "styles" }]]);
  });

  test("without a configured name each request makes a new element, and nothing is revealed", () => {
    const { roots, now, taken } = rootsOf({});
    roots.constructStyles({});
    expect(taken().filter(([, parent]) => parent === "e")).toEqual(Array(3).fill(["create", "e", { name: undefined }]));
    expect(roots.getOrCreateRootLayoutElement()).not.toBe(roots.getOrCreateRootLayoutElement());
    taken();
    roots.reveal();
    now.context = {};
    roots.reveal();
    expect(taken()).toEqual([]);
  });
});

describe("the style elements", () => {
  test("hold the variables, the project's animations, the built-in styles with the layout roots, and the author's styles", () => {
    const { roots, now, taken } = rootsOf();
    now.context["animation"] = { $default: { a: 1 }, shake: { b: 2 } };
    roots.constructStyles({ "--a": "1" });
    const made = taken().slice(2) as [string, string, ElementState][];
    expect(made.map(([, parent, { name, type, style }]) => [parent, name, type, style])).toEqual(
      ["variables", "animations", "builtins", "styles"].map((name) => ["e-styles-0", `style-${name}`, "style", { display: "none" }]),
    );
    expect(made[0]![2].content).toEqual({ styles: { "": { "--a": "1" } } });
    expect(made[1]![2].content).toEqual({ animations: { shake: { b: 2 } } });
    expect(made[2]![2].content).toMatchObject({ styles: { box: { color: "red" }, "#data-layout-root": { display: "flex" } } });
    expect(made[2]![2].content).not.toHaveProperty("authored");
    expect(made[3]![2].content).toEqual({ styles: { panel: { color: "blue" } }, authored: true });
  });

  test("leave out the animations when the project has none", () => {
    const { roots, taken } = rootsOf();
    roots.constructStyles({});
    expect(taken().slice(2).map(([, , state]) => (state as ElementState).name)).toEqual(["style-variables", "style-builtins", "style-styles"]);
  });
});
