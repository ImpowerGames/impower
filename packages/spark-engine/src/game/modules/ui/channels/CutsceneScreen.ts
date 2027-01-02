import { CUTSCENE_LAYOUT } from "@impower/sparkdown/src/compiler/syntax";
import { CUTSCENE_SHOWN } from "../classes/messages/PlayCutsceneMessage";
import type { PresenceTimeline } from "../compose/PresenceTimeline";
import type { LayoutMove, LayoutNavigator } from "../navigation/LayoutNavigator";
import type { MountedLayouts } from "../navigation/MountedLayouts";
import type { VmBindingRuntime } from "../reactive/VmBindingRuntime";
import type { ElementTree } from "../tree/ElementTree";

export interface CutsceneScreenParts {
  readonly bindings: Pick<VmBindingRuntime, "reportError">;
  readonly layouts: Pick<MountedLayouts, "get">;
  readonly navigator: Pick<LayoutNavigator, "closeLayout" | "openLayout" | "standAhead" | "whenMounted">;
  readonly timeline: Pick<PresenceTimeline, "looksOf">;
  readonly tree: Pick<ElementTree, "screenEdits">;
}

const HIDDEN_WITHOUT_VIDEO = { style: { visibility: `var(${CUTSCENE_SHOWN}, hidden)` } };

export class CutsceneScreen {
  protected _unclaimed = false;

  constructor(protected readonly _parts: CutsceneScreenParts) {}

  get root(): string | undefined {
    return this._parts.layouts.get(CUTSCENE_LAYOUT)?.element.id;
  }

  get arrivesByStyle(): boolean {
    return this._parts.timeline.looksOf({ layout: CUTSCENE_LAYOUT }).show;
  }

  open(instant: boolean): Promise<void> | undefined {
    const opening = this.show({ instant, awaitsFonts: this.root === undefined });
    return this.root === undefined ? Promise.race([opening, this._parts.navigator.whenMounted(CUTSCENE_LAYOUT)]) : undefined;
  }

  keep(): void {
    const { navigator, tree } = this._parts;
    const edits = tree.screenEdits;
    this._unclaimed = false;
    navigator.standAhead(CUTSCENE_LAYOUT);
    tree.screenEdits = edits;
  }

  close(instant: boolean): void {
    const { bindings, navigator, tree } = this._parts;
    const edits = tree.screenEdits;
    navigator.closeLayout(CUTSCENE_LAYOUT, { instant, routed: true }).catch((e) => {
      bindings.reportError("Could not close the cutscene layout", e);
    });
    tree.screenEdits = edits;
  }

  beginRedraw(): void {
    this._unclaimed = true;
  }

  settleRedraw(): void {
    if (this._unclaimed) {
      this._unclaimed = false;
      this.close(true);
    }
  }

  protected show(move: LayoutMove): Promise<void> {
    const { bindings, navigator } = this._parts;
    this._unclaimed = false;
    return navigator.openLayout(CUTSCENE_LAYOUT, { ...move, routed: true, byGame: { root: HIDDEN_WITHOUT_VIDEO } }).catch((e) => {
      bindings.reportError("Could not open the cutscene layout", e);
    });
  }
}
