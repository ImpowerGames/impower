import { optionGatesOf } from "@impower/sparkdown/src/program/optionGatesOf";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import {
  pinnedOptionsOf,
  type PinnedOptions,
  type RoutePin,
  type RoutePlan,
} from "@impower/sparkdown/src/route";
import type { ProgramView } from "../program/ProgramView";

interface OptionsAt {
  readonly root: ProgramRoot;
  readonly pins: readonly RoutePin[];
  readonly value: PinnedOptions;
}

type ChoiceKeys = Pick<RoutePlan, "pins" | "played">;

const optionsAt = (
  held: OptionsAt | undefined,
  root: ProgramRoot,
  pins: readonly RoutePin[],
  gatesOf?: Parameters<typeof pinnedOptionsOf>[2],
): OptionsAt =>
  held && held.root === root && held.pins === pins
    ? held
    : {
        root,
        pins,
        value: pinnedOptionsOf(
          pins,
          (uri, line) => root.optionAt(uri, line),
          gatesOf,
        ),
      };

export const sameChoiceKeys = (a: ChoiceKeys, b: ChoiceKeys): boolean =>
  (a.pins ?? "") === (b.pins ?? "") && (a.played ?? "") === (b.played ?? "");

export class RouteChoices {
  protected readonly _view: ProgramView;

  protected _routePins: readonly RoutePin[] = [];
  get routePins(): readonly RoutePin[] {
    return this._routePins;
  }
  set routePins(pins: readonly RoutePin[]) {
    this._routePins = pins;
  }

  protected _playedChoices: readonly RoutePin[] = [];
  get playedChoices(): readonly RoutePin[] {
    return this._playedChoices;
  }
  set playedChoices(played: readonly RoutePin[]) {
    this._playedChoices = played;
  }

  protected _pinnedOptions?: OptionsAt;

  protected _playedOptions?: OptionsAt;

  constructor(view: ProgramView) {
    this._view = view;
  }

  get pinnedOptions(): PinnedOptions {
    const root = this._view.root;
    this._pinnedOptions = optionsAt(
      this._pinnedOptions,
      root,
      this._routePins,
      (option) => optionGatesOf(root, option),
    );
    return this._pinnedOptions.value;
  }

  get playedOptions(): PinnedOptions {
    this._playedOptions = optionsAt(
      this._playedOptions,
      this._view.root,
      this._playedChoices,
    );
    return this._playedOptions.value;
  }

  get keys(): ChoiceKeys {
    return { pins: this.pinnedOptions.key, played: this.playedOptions.key };
  }
}
