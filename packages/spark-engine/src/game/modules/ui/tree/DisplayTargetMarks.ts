import { DISPLAY_TARGET_ATTRIBUTE, DISPLAY_TARGETS } from "@impower/sparkdown/src/compiler/syntax";
import type { Element } from "../classes/helpers/Element";
import { UpdateElementMessage } from "../classes/messages/UpdateElementMessage";
import type { BeatComposer } from "../compose/BeatComposer";
import type { ElementTree } from "./ElementTree";

export interface DisplayTargetPort {
  replaying(): boolean;
  breakpoints(): Record<string, number>;
}

const carriesDisplayTarget = (element: Element): boolean =>
  element.name.split(" ").some((c) => DISPLAY_TARGETS.includes(c));

export class DisplayTargetMarks {
  protected _changed = false;

  constructor(
    protected readonly _tree: Pick<ElementTree, "displayTargetElements" | "noteDisplayTarget" | "root">,
    protected readonly _composer: Pick<BeatComposer, "addToBatch">,
    protected readonly _port: DisplayTargetPort,
  ) {}

  noteChanged(element: Element): void {
    if (carriesDisplayTarget(element)) {
      this._changed = true;
    }
  }

  markDisplayTargets(): void {
    if (!this._changed || this._port.replaying()) {
      return;
    }
    this._changed = false;
    const root = this._tree.root;
    if (!root) {
      return;
    }
    const reached = new Map<Element, string[]>();
    for (const target of DISPLAY_TARGETS) {
      for (const element of this._tree.displayTargetElements(root, target)) {
        const targets = reached.get(element);
        if (targets) {
          if (!targets.includes(target)) {
            targets.push(target);
          }
        } else {
          reached.set(element, [target]);
        }
      }
    }
    const visit = (element: Element) => {
      if (carriesDisplayTarget(element)) {
        const mark = reached.get(element)?.join(" ") ?? null;
        if (this._tree.noteDisplayTarget(element, mark)) {
          this._composer.addToBatch(
            UpdateElementMessage.type.request({
              element: element.id,
              attributes: { [DISPLAY_TARGET_ATTRIBUTE]: mark },
              breakpoints: this._port.breakpoints(),
            }),
          );
        }
      }
      for (const child of element.children) {
        visit(child);
      }
    };
    visit(root);
  }
}
