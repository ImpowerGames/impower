import type { UIContext } from "../media/PictureResolver";
import type { LayoutNavigator } from "../navigation/LayoutNavigator";
import type { MountedLayouts } from "../navigation/MountedLayouts";
import type { VmBindingRuntime } from "../reactive/VmBindingRuntime";

export interface GameScreenParts {
  readonly bindings: Pick<VmBindingRuntime, "reportError" | "setHostField">;
  readonly layouts: Pick<MountedLayouts, "has">;
  readonly navigator: Pick<LayoutNavigator, "closeLayout" | "openLayout" | "whenMounted">;
}

export interface GameScreenPort {
  context(): UIContext;
  loadingConfig(): { loading_min: number; loading_transition?: string } | undefined;
  refreshLayouts(): void;
}

interface LoadingFields {
  active: boolean;
  name: string;
  loaded: number;
  total: number;
  progress: number;
  percent: number;
}

interface Loading {
  openedAt: number;
  transition?: string;
  opening?: Promise<void>;
}

const clausesOf = (transition: string | undefined) => (transition ? [{ using: transition }] : undefined);

export class GameScreens {
  protected _loading?: Loading;

  protected _reported?: string;

  constructor(
    protected readonly _parts: GameScreenParts,
    protected readonly _port: GameScreenPort,
  ) {}

  get loading(): boolean {
    return Boolean(this._loading);
  }

  openEnding(): void {
    const { bindings, navigator } = this._parts;
    this.setTable("ending", { active: true });
    this._port.refreshLayouts();
    const { config, system } = this._port.context();
    navigator
      .openLayout("ending", {
        clauses: clausesOf(config?.ui?.ending_transition),
        instant:
          Boolean(system.previewing) ||
          Boolean(system.skipping) ||
          !system.transitions,
      })
      .catch((e) => {
        bindings.reportError("Could not open the ending layout", e);
      });
  }

  beginLoading(transition?: string, scene?: string): void {
    const { bindings, layouts, navigator } = this._parts;
    const { system } = this._port.context();
    if (system.previewing || system.simulating) {
      return;
    }
    const resolved = transition ?? this._port.loadingConfig()?.loading_transition;
    const loading: Loading = { openedAt: system.now(), transition: resolved };
    this._loading = loading;
    this._reported = undefined;
    this.setLoadingFields({ active: true, name: scene ?? "", loaded: 0, total: 0, progress: 0, percent: 0 });
    this._port.refreshLayouts();
    if (!layouts.has("loading")) {
      loading.opening = navigator
        .openLayout("loading", { clauses: clausesOf(resolved), instant: !system.transitions })
        .catch((e) => {
          bindings.reportError("Could not open the loading layout", e);
        });
    }
  }

  updateLoading({ loaded, total }: { loaded: number; total: number }): void {
    if (!this._loading && !this._parts.layouts.has("loading")) {
      return;
    }
    const reported = `${loaded}/${total}`;
    if (this._reported === reported) {
      return;
    }
    this._reported = reported;
    const ratio = total > 0 ? Math.min(1, loaded / total) : 0;
    this.setLoadingFields({ loaded, total, progress: Math.round(ratio * 100) / 100, percent: Math.round(ratio * 100) });
    this._port.refreshLayouts();
  }

  async endLoading(): Promise<void> {
    const { layouts, navigator } = this._parts;
    const loading = this._loading;
    this._loading = undefined;
    if (!loading) {
      return;
    }
    if (loading.opening && !layouts.has("loading")) {
      await Promise.race([loading.opening, navigator.whenMounted("loading")]);
    }
    this.setLoadingFields(this._reported === undefined ? { active: false, progress: 1, percent: 100 } : { active: false });
    this._reported = undefined;
    this._port.refreshLayouts();
    const minSeconds = this._port.loadingConfig()?.loading_min ?? 0;
    const elapsedMs = this._port.context().system.now() - loading.openedAt;
    const waitMs = Math.max(0, minSeconds * 1000 - elapsedMs);
    if (waitMs > 0) {
      await new Promise<void>((resolve) => this._port.context().system.setTimeout(resolve, waitMs));
    }
    await navigator.closeLayout("loading", {
      clauses: clausesOf(loading.transition),
      instant: !this._port.context().system.transitions,
    });
  }

  protected setLoadingFields(fields: Partial<LoadingFields>): void {
    this.setTable("loading", fields);
  }

  protected setTable(name: "loading" | "ending", fields: Partial<LoadingFields>): void {
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined && !this._parts.bindings.setHostField(["game", name, key], value)) {
        return;
      }
    }
  }
}
