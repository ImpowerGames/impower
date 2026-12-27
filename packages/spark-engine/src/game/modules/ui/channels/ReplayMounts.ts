import type { MountedLayouts } from "../navigation/MountedLayouts";
import type { ReactiveTreeReconciler } from "../reactive/ReactiveTreeReconciler";
import type { CastChannel } from "./CastChannel";
import type { StreamChannel } from "./StreamChannel";

export class ReplayMounts {
  protected _putBack?: () => void;

  constructor(
    protected readonly _layouts: Pick<MountedLayouts, "setAside">,
    protected readonly _reconciler: Pick<ReactiveTreeReconciler, "endRegionsWithin">,
    protected readonly _streams: Pick<StreamChannel, "setMountsAside">,
    protected readonly _casts: Pick<CastChannel, "setMountsAside">,
  ) {}

  setAside(): void {
    const returnLayouts = this._layouts.setAside();
    const returnStreams = this._streams.setMountsAside();
    const returnCasts = this._casts.setMountsAside();
    this._putBack = () => {
      for (const { element } of returnLayouts()) {
        this._reconciler.endRegionsWithin(element);
      }
      returnStreams();
      returnCasts();
    };
  }

  putBack(): void {
    this._putBack?.();
    this._putBack = undefined;
  }
}
