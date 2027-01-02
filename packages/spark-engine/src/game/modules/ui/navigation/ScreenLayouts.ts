import { LayoutVerb } from "@impower/sparkdown/language/sparkdown.layout-verbs";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { StartingDisplayMode } from "../../../core/types/StartingDisplayMode";
import { ownEntry } from "../../../core/utils/ownEntry";
import type { Element } from "../classes/helpers/Element";
import type { BeatComposer } from "../compose/BeatComposer";
import type { LayoutCatalog } from "../inspect/LayoutCatalog";
import type { UIContext } from "../media/PictureResolver";
import type { ReactiveTreeReconciler } from "../reactive/ReactiveTreeReconciler";
import type { ScreenBuild } from "../reactive/ScreenBuild";
import type { VmBindingRuntime } from "../reactive/VmBindingRuntime";
import type { UIStateStore } from "../state/UIStateStore";
import type { ElementState } from "../types/ElementState";
import type { LayoutMounts } from "./LayoutMounts";
import type { LayoutNavigator } from "./LayoutNavigator";
import type { LayoutPath } from "./layoutPaths";
import { ALWAYS_OPEN_LAYOUTS, MANAGED_LAYOUTS } from "./layoutTree";
import type { MountedLayouts } from "./MountedLayouts";
import type { OpenShowings } from "./OpenShowings";
import type { ReplayedBranches } from "./ReplayedBranches";

export interface ScreenLayoutParts {
  readonly store: Pick<UIStateStore, "state">;
  readonly catalog: Pick<LayoutCatalog, "tree">;
  readonly layouts: Pick<MountedLayouts, "clear" | "has">;
  readonly showings: Pick<OpenShowings, "open">;
  readonly replayed: Pick<ReplayedBranches, "follow">;
  readonly mounts: Pick<LayoutMounts, "mount" | "refresh">;
  readonly navigator: Pick<LayoutNavigator, "applyLayoutInstructions" | "mountRestored" | "releaseClosed">;
  readonly build: Pick<ScreenBuild, "watched">;
  readonly bindings: Pick<VmBindingRuntime, "restoreChanges" | "takeChanges">;
  readonly reconciler: Pick<ReactiveTreeReconciler, "refresh" | "refreshesAll">;
  readonly composer: Pick<BeatComposer, "flush">;
}

export interface ScreenLayoutPort {
  sparkle(): SparkProgram["sparkle"];
  context(): UIContext | undefined;
  replaying(): boolean;
  reactive(): boolean;
  routed(): boolean;
  layoutsElement(): Element;
  updateElement(element: Element, state: ElementState): void;
  hideUnwritten(root: Element): void;
  holdRooms(): void;
  reveal(): void;
  restoreContent(): Promise<unknown>[];
}

export class ScreenLayouts {
  constructor(
    protected readonly _parts: ScreenLayoutParts,
    protected readonly _port: ScreenLayoutPort,
  ) {}

  construct(asked: readonly string[]): void {
    const { catalog, layouts, mounts, build, bindings } = this._parts;
    layouts.clear();
    const declared = this._port.sparkle()?.layouts;
    if (!declared) {
      return;
    }
    const names = asked.length > 0 ? asked : ALWAYS_OPEN_LAYOUTS;
    const watched = build.watched(() => {
      for (const name of names) {
        if (name && !name.startsWith("$") && ownEntry(declared, name)) {
          mounts.mount(catalog.tree.placeOf(name));
        }
      }
    });
    if (!watched) {
      bindings.takeChanges();
    }
  }

  openInitial(names: readonly string[], settle: boolean, mode: StartingDisplayMode): Promise<void> | undefined {
    const { store, layouts, navigator } = this._parts;
    store.state.layout ??= [];
    store.state.displayMode = mode;
    const closed = names.filter((name) => !MANAGED_LAYOUTS.has(name) || !layouts.has(name));
    return closed.length > 0
      ? navigator.applyLayoutInstructions(
          closed.map((name) => ({ control: LayoutVerb.open, name })),
          settle,
        )
      : undefined;
  }

  refresh(rereadAll = false): void {
    if (this._port.replaying()) {
      this._parts.replayed.follow();
      return;
    }
    if (!this._port.reactive() || this._port.context()?.system?.simulating) {
      return;
    }
    const { reconciler, mounts, composer } = this._parts;
    reconciler.refresh((refreshScope) => {
      mounts.refresh(refreshScope);
    }, rereadAll);
    this._port.holdRooms();
    composer.flush();
  }

  async restore(storyReplaced = false): Promise<void> {
    const { store, showings, mounts, navigator, build, bindings } = this._parts;
    if (store.state.layout && this._port.reactive()) {
      let remounted = false;
      const mount = (path: LayoutPath) => {
        build.watched(() => {
          const [root] = mounts.mount(path);
          if (root) {
            this._port.hideUnwritten(root.element);
          }
        });
        remounted = true;
      };
      for (const { path, auto } of showings.open() ?? []) {
        const restored = auto && this._port.routed() ? undefined : navigator.mountRestored(path, mount);
        if (restored && !(await restored)) {
          return;
        }
      }
      if (remounted) {
        bindings.takeChanges();
        this._port.reveal();
      }
    }
    if (storyReplaced) {
      this.refresh(true);
    }
    navigator.releaseClosed();
    await Promise.all(this._port.restoreContent());
  }

  moved(layout: string): boolean {
    const { layouts, reconciler, bindings } = this._parts;
    if (this._port.replaying() || !layouts.has(layout)) {
      return true;
    }
    const previewing = this._port.context()?.system?.previewing;
    if (reconciler.refreshesAll || (previewing != null && previewing !== false)) {
      return true;
    }
    const changes = bindings.takeChanges();
    bindings.restoreChanges(changes);
    return changes.globals.length > 0 || changes.tables.length > 0;
  }

  toggle(names: readonly string[], shown: boolean): void {
    for (const name of names) {
      const element = name ? this._port.layoutsElement().findChild(name) : undefined;
      if (element) {
        this._port.updateElement(element, { attributes: { hidden: shown ? null : "" } });
      }
    }
  }
}
