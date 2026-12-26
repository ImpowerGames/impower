import { ownEntry } from "../../../core/utils/ownEntry";
import type { Element } from "../classes/helpers/Element";
import type { UIStateStore } from "../state/UIStateStore";
import type { ElementTree } from "../tree/ElementTree";
import type { ElementState } from "../types/ElementState";

type TargetPatch = Record<string, string | null>;

export interface TargetPatchPort {
  simulating(): boolean;
  saveState(target: string, patch: TargetPatch | null): void;
  updateElement(element: Element, state: ElementState): void;
}

export interface StylePort extends TargetPatchPort {
  waits(element: Element): boolean;
  saveEntryStyle(target: string, style: TargetPatch | null, waiting: boolean): void;
}

export class StyleChannel {
  constructor(
    protected readonly _store: UIStateStore,
    protected readonly _tree: Pick<ElementTree, "findElements">,
    protected readonly _port: StylePort,
  ) {}

  async restore(target: string, within?: (element: Element) => boolean) {
    const state = ownEntry(this._store.state.style, target);
    if (state) {
      await this.applyChanges(target, state, false, within);
    }
  }

  async applyChanges(
    target: string,
    style: TargetPatch | null,
    waiting = false,
    within?: (element: Element) => boolean,
  ) {
    for (const targetEl of this._tree.findElements(target)) {
      if (targetEl && (!within || within(targetEl)) && (!waiting || this._port.waits(targetEl))) {
        this._port.updateElement(targetEl, { style });
      }
    }
  }

  async update(target: string, style: TargetPatch | null) {
    this._port.saveState(target, style);
    this._port.saveEntryStyle(target, style, false);
    if (!this._port.simulating()) {
      await this.applyChanges(target, style);
    }
  }

  async updateWaiting(target: string, style: TargetPatch | null) {
    this._port.saveState(target, style);
    this._port.saveEntryStyle(target, style, true);
    if (!this._port.simulating()) {
      await this.applyChanges(target, style, true);
    }
  }
}

export class AttributesChannel {
  constructor(
    protected readonly _store: UIStateStore,
    protected readonly _tree: Pick<ElementTree, "findElements">,
    protected readonly _port: TargetPatchPort,
  ) {}

  async restore(
    target: string,
    within?: (element: Element) => boolean,
    omit?: ReadonlySet<string>,
  ) {
    const saved = ownEntry(this._store.state.attributes, target);
    const state =
      saved && omit?.size
        ? Object.fromEntries(Object.entries(saved).filter(([name]) => !omit.has(name)))
        : saved;
    if (state && Object.keys(state).length > 0) {
      await this.applyChanges(target, state, within);
    }
  }

  async applyChanges(
    target: string,
    attributes: TargetPatch | null,
    within?: (element: Element) => boolean,
  ) {
    for (const targetEl of this._tree.findElements(target)) {
      if (targetEl && (!within || within(targetEl))) {
        this._port.updateElement(targetEl, { attributes });
      }
    }
  }

  async update(target: string, attributes: TargetPatch | null) {
    this._port.saveState(target, attributes);
    if (!this._port.simulating()) {
      await this.applyChanges(target, attributes);
    }
  }
}
