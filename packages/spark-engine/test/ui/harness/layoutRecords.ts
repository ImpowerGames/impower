import { expect } from "vitest";
import type { Element } from "../../../src/game/modules/ui/classes/helpers/Element";
import { LayoutCatalog } from "../../../src/game/modules/ui/inspect/LayoutCatalog";
import { MountedLayouts, type MountedLayout } from "../../../src/game/modules/ui/navigation/MountedLayouts";
import { OpenShowings } from "../../../src/game/modules/ui/navigation/OpenShowings";
import { makeScope } from "../../../src/game/modules/ui/reactive/reactiveRegions";
import { UIStateStore } from "../../../src/game/modules/ui/state/UIStateStore";
import { elementParts } from "./elementParts";
import { compileUI } from "./uiTestHarness";

export const PHONE = `replace layout stage {
}
layout phone {
  frame { slot { chat | calls } }
}
replace layout chat {
  content #kind=title { text }
  portrait { image }
}
layout calls {
  content #kind=title { text }
}
layout note {
  caption { text }
  portrait { image }
}
replace layout main {
  content #kind=dialogue { text }
}
`;

export function layoutRecords(source = PHONE) {
  const { program, errors } = compileUI(`${source}\nscene start\n  hello\nend\n`);
  expect(errors).toEqual([]);
  const catalog = new LayoutCatalog({ sparkle: () => program.sparkle, context: () => ({}) });
  catalog.rebuild();
  const store = new UIStateStore();
  const layouts = new MountedLayouts();
  const showings = new OpenShowings({ store, catalog, layouts, shownClears: { beginLine: () => {}, moved: () => {}, settleLine: () => {} } });
  const elements = elementParts();
  const mount = (...path: string[]): MountedLayout => {
    const shown = catalog.tree.showings(path).at(-1)!;
    const element: Element = elements.add(elements.root, shown.name);
    const showing: MountedLayout = { ...shown, element, scope: makeScope({}) };
    layouts.set(showing);
    return showing;
  };
  return { sparkle: () => program.sparkle, catalog, store, layouts, showings, mount, ...elements };
}
