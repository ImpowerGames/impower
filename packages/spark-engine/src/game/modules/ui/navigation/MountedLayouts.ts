import type { Element } from "../classes/helpers/Element";
import type { ReactiveScope, SlotRegion } from "../reactive/reactiveRegions";
import type { ShownLayout } from "./layoutTree";

export interface SlotHosts {
  regions: WeakSet<SlotRegion>;
  fallback?: SlotRegion;
}

export interface MountedLayout extends ShownLayout {
  element: Element;
  scope: ReactiveScope;
  parent?: MountedLayout;
  slot?: SlotRegion;
  hosts?: SlotHosts;
  ahead?: true;
}

export const hostsOf = (showing: MountedLayout): MountedLayout[] => [
  showing,
  ...(showing.parent ? hostsOf(showing.parent) : []),
];

export class MountedLayouts {
  protected _showings = new Map<string, MountedLayout>();

  protected readonly _roots = new WeakMap<Element, MountedLayout>();

  has(key: string): boolean {
    return this._showings.has(key);
  }

  get(key: string): MountedLayout | undefined {
    return this._showings.get(key);
  }

  *values(): Generator<MountedLayout> {
    for (const showing of this._showings.values()) {
      if (!showing.frame) {
        yield showing;
      }
    }
  }

  *keys(): Generator<string> {
    for (const { key } of this.values()) {
      yield key;
    }
  }

  frames(): MountedLayout[] {
    return [...this._showings.values()].filter(({ frame }) => frame);
  }

  ahead(): MountedLayout[] {
    return [...this._showings.values()].filter(({ ahead }) => ahead);
  }

  frame(name: string): MountedLayout | undefined {
    return this._showings.get(`screen:${name}`);
  }

  named(name: string): MountedLayout[] {
    return [...this.values()].filter((showing) => showing.name === name);
  }

  children(host: MountedLayout): MountedLayout[] {
    return [...this.values()].filter(({ parent }) => parent === host);
  }

  within(showing: MountedLayout): MountedLayout[] {
    return [showing, ...this.children(showing).flatMap((child) => this.within(child))];
  }

  around(element: Element): MountedLayout | undefined {
    for (let at: Element | null = element; at; at = at.parent) {
      const showing = this._roots.get(at);
      if (showing) {
        return this._showings.get(showing.key) === showing ? showing : undefined;
      }
    }
    return undefined;
  }

  set(showing: MountedLayout): void {
    this._showings.set(showing.key, showing);
    this._roots.set(showing.element, showing);
  }

  delete(...showings: readonly MountedLayout[]): void {
    showings.forEach(({ key }) => this._showings.delete(key));
  }

  clear(): void {
    this._showings = new Map();
  }

  setAside(): () => MountedLayout[] {
    const aside = this._showings;
    this._showings = new Map();
    return () => {
      const dropped = [...this._showings.values()];
      this._showings = aside;
      return dropped;
    };
  }
}
