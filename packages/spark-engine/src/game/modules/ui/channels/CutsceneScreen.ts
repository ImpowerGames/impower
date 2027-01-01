import { CUTSCENE_LAYOUT } from "@impower/sparkdown/src/compiler/syntax";
import { CUTSCENE_SHOWN } from "../classes/messages/PlayCutsceneMessage";
import type { LayoutNavigator } from "../navigation/LayoutNavigator";
import type { MountedLayouts } from "../navigation/MountedLayouts";
import type { VmBindingRuntime } from "../reactive/VmBindingRuntime";
import type { ElementTree } from "../tree/ElementTree";

export interface CutsceneScreenParts {
  readonly bindings: Pick<VmBindingRuntime, "reportError">;
  readonly layouts: Pick<MountedLayouts, "get">;
  readonly navigator: Pick<LayoutNavigator, "closeLayout" | "openLayout" | "whenMounted">;
  readonly tree: Pick<ElementTree, "screenEdits">;
}

const HIDDEN_WITHOUT_VIDEO = { style: { visibility: `var(${CUTSCENE_SHOWN}, hidden)` } };

export class CutsceneScreen {
  protected _unclaimed = false;

  constructor(protected readonly _parts: CutsceneScreenParts) {}

  get root(): string | undefined {
    return this._parts.layouts.get(CUTSCENE_LAYOUT)?.element.id;
  }

  open(instant: boolean): Promise<void> | undefined {
    const { bindings, navigator } = this._parts;
    this._unclaimed = false;
    const opening = navigator
      .openLayout(CUTSCENE_LAYOUT, { instant, routed: true, byGame: { root: HIDDEN_WITHOUT_VIDEO } })
      .catch((e) => {
        bindings.reportError("Could not open the cutscene layout", e);
      });
    return this.root === undefined ? Promise.race([opening, navigator.whenMounted(CUTSCENE_LAYOUT)]) : undefined;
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
}
