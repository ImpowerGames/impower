import type { SlotNode, SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { ownEntry } from "../../../core/utils/ownEntry";
import type { Element } from "../classes/helpers/Element";
import type { PresenceTimeline } from "../compose/PresenceTimeline";
import type { LayoutCatalog } from "../inspect/LayoutCatalog";
import { anchorFor, liveSlotOf, makeScope, type ReactiveScope, type SlotRegion } from "../reactive/reactiveRegions";
import type { ReactiveTreeReconciler } from "../reactive/ReactiveTreeReconciler";
import { isWithin } from "../tree/ElementTree";
import type { ElementState } from "../types/ElementState";
import { layoutRoot, type LayoutRootPlace } from "../utils/layoutRoots";
import type { LayoutPath } from "./layoutPaths";
import type { ShownLayout } from "./layoutTree";
import type { MountedLayout, MountedLayouts } from "./MountedLayouts";

export interface LayoutMountPort {
  sparkle(): SparkProgram["sparkle"];
  layoutsElement(): Element;
  createElement(parent: Element, state: ElementState, before: Element | null): Element;
  updateElement(element: Element, state: ElementState): void;
  destroyElement(element: Element): void;
  hideUnwritten(root: Element): void;
  rewriteRemounted(roots: Element[]): void;
  layoutMounted(root: Element): void;
}

export class LayoutMounts {
  constructor(
    protected readonly _mounted: MountedLayouts,
    protected readonly _catalog: LayoutCatalog,
    protected readonly _reconciler: Pick<ReactiveTreeReconciler, "appendSlot" | "mountChildren">,
    protected readonly _timeline: Pick<PresenceTimeline, "noteRoot">,
    protected readonly _port: LayoutMountPort,
  ) {}

  drawn(path: LayoutPath): ShownLayout[] {
    const drawn = this._catalog.tree.showings(path).filter((shown) => this._catalog.draws(shown));
    return drawn.some(({ frame }) => !frame) ? drawn : [];
  }

  missing(path: LayoutPath): ShownLayout[] {
    return this.drawn(path).filter(({ key }) => !this._mounted.has(key));
  }

  mount(path: LayoutPath): MountedLayout[] {
    const mounted: MountedLayout[] = [];
    let parent: MountedLayout | undefined;
    for (const shown of this.drawn(path)) {
      const standing = this._mounted.get(shown.key);
      if (standing) {
        parent = standing;
      } else {
        parent = this.construct(shown, parent);
        mounted.push(parent);
      }
    }
    return mounted;
  }

  leaveSlot({ slot, element }: MountedLayout): void {
    if (slot) {
      slot.content = slot.content.filter((it) => !("el" in it && it.el === element));
    }
  }

  refresh(refreshScope: (scope: ReactiveScope) => void): void {
    for (const { key } of [...this._mounted.frames(), ...this._mounted.values()]) {
      const showing = this._mounted.get(key);
      if (showing) {
        refreshScope(showing.scope);
        this.rehost(showing);
      }
    }
  }

  protected rehost(host: MountedLayout): void {
    const slot = this.slotOf(host);
    if (!slot) {
      return;
    }
    for (const child of this._mounted.children(host)) {
      const placed = isWithin(child.element, host.element);
      if (placed && child.slot === slot) {
        continue;
      }
      const inside = this._mounted.within(child);
      if (placed) {
        this._port.destroyElement(child.element);
      }
      this.leaveSlot(child);
      const remounted = this.remount(inside, host);
      const [top] = remounted;
      if (top) {
        remounted
          .filter(({ ahead, parent }) => ahead && !parent?.ahead)
          .forEach(({ element }) => this._port.updateElement(element, { style: { visibility: "hidden" } }));
        this._port.hideUnwritten(top.element);
        this._port.rewriteRemounted([top.element]);
      }
    }
  }

  protected remount(showings: readonly MountedLayout[], host: MountedLayout): MountedLayout[] {
    const renewed = new Map<MountedLayout | undefined, MountedLayout>([[showings[0]?.parent, host]]);
    return showings.flatMap((showing) => {
      const parent = renewed.get(showing.parent);
      if (!parent || !this._catalog.draws(showing)) {
        this._mounted.delete(showing);
        return [];
      }
      const { path, key, root, name, frame } = showing;
      const again = this.construct({ path, key, root, name, frame }, parent);
      if (showing.ahead) {
        again.ahead = true;
      }
      renewed.set(showing, again);
      return [again];
    });
  }

  protected construct(shown: ShownLayout, parent: MountedLayout | undefined): MountedLayout {
    const { name, root, frame } = shown;
    const slot = parent && this.slotOf(parent);
    const element = this._port.createElement(
      slot?.parent ?? parent?.element ?? this._port.layoutsElement(),
      layoutRoot(this.rootName(shown), this.placeIn(parent, slot)),
      slot ? anchorFor(slot) : null,
    );
    slot?.content.push({ el: element });
    const scope = makeScope({}, { base: this._catalog.rootOf(root) });
    const showing: MountedLayout = { ...shown, element, scope, ...(parent ? { parent } : {}), ...(slot ? { slot } : {}) };
    this._timeline.noteRoot(element, frame ? { screen: name } : { layout: name });
    if (frame || this._catalog.tree.listOf(name).length > 0) {
      this.host(showing);
    }
    this._mounted.set(showing);
    const group = this._reconciler.mountChildren(element, this.bodyOf(shown), scope, null);
    if (showing.hosts) {
      const fallback = this._reconciler.appendSlot(element, scope, group);
      showing.hosts.regions.add(fallback);
      showing.hosts.fallback = fallback;
    }
    if (frame) {
      this._port.hideUnwritten(element);
    } else {
      this._port.layoutMounted(element);
    }
    return showing;
  }

  protected host(showing: MountedLayout): void {
    const { scope, frame } = showing;
    const regions = new WeakSet<SlotRegion>();
    showing.hosts = { regions };
    const host = (region: SlotRegion, node: SlotNode) => {
      if (frame || node.entries?.length) {
        regions.add(region);
      }
    };
    scope.slots = new Map([["", { children: [], scope, host }]]);
  }

  protected slotOf({ element, scope, hosts }: MountedLayout): SlotRegion | undefined {
    return hosts && liveSlotOf({ element, scope, hosts: hosts.regions });
  }

  protected placeIn(parent: MountedLayout | undefined, slot: SlotRegion | undefined): LayoutRootPlace {
    if (!parent) {
      return "cover";
    }
    return slot === parent.hosts?.fallback ? "fill" : "slot";
  }

  protected rootName({ name, frame }: ShownLayout): string {
    const screen = frame ? ownEntry(this._port.sparkle()?.screens, name) : undefined;
    return screen ? this._catalog.screenRootName(screen) : this._catalog.layoutRootName(name);
  }

  protected bodyOf({ name, frame }: ShownLayout) {
    const sparkle = this._port.sparkle();
    return (frame ? ownEntry(sparkle?.screens, name) : ownEntry(sparkle?.layouts, name))?.children ?? [];
  }
}
