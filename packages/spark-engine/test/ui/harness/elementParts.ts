import type { Element } from "../../../src/game/modules/ui/classes/helpers/Element";
import { ElementTree } from "../../../src/game/modules/ui/tree/ElementTree";

export interface SentMessage {
  method: string;
  params?: unknown;
}

export function elementParts() {
  const tree = new ElementTree(
    {
      nodePath: (node) => (node as { path?: string }).path,
      isSlotPath: (path) => path.endsWith("slot"),
      isMarked: () => false,
    },
    { marks: () => false },
    () => false,
  );
  const root = tree.create(null, "e", "div", "");
  tree.root = root;
  const add = (parent: Element, name: string, before?: Element): Element =>
    tree.create(parent, `${parent.id}-${name.replace(/ /g, "_")}-${parent.nextChildIndex(name)}`, "div", name, before);
  const sent: SentMessage[] = [];
  const enqueue = (message: SentMessage) => void sent.push(message);
  const taken = () => sent.splice(0).map(({ method, params }) => [method, params]);
  const names = (elements: readonly Element[]) => elements.map(({ id }) => id);
  return { tree, root, add, enqueue, sent, taken, names };
}
