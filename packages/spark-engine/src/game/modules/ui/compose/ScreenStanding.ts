import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { CastChannel } from "../channels/CastChannel";
import type { LoadedContent } from "../channels/LoadedContent";
import type { StyleImageController } from "../media/StyleImageController";
import type { LayoutNavigator } from "../navigation/LayoutNavigator";
import type { ScreenBuild } from "../reactive/ScreenBuild";
import type { UIStateStore } from "../state/UIStateStore";
import type { ElementTree } from "../tree/ElementTree";
import type { ImageState } from "../types/ImageState";
import type { StandingScreen } from "../types/StandingScreen";
import { sameValue } from "../utils/changedRecords";
import type { LiveClears } from "../utils/liveClears";
import type { BeatComposer } from "./BeatComposer";
import type { BeatWait } from "./Composition";
import type { PresenceTimeline } from "./PresenceTimeline";

export interface ScreenStandingParts {
  readonly store: Pick<UIStateStore, "contentRecords" | "screenState" | "state">;
  readonly build: Pick<ScreenBuild, "keptValues" | "number" | "refusal" | "shows">;
  readonly content: Pick<LoadedContent, "layoutsInOpenOrder" | "restoresFrom">;
  readonly tree: Pick<ElementTree, "listens" | "screenEdits">;
  readonly clears: Pick<LiveClears, "targets">;
  readonly styleImages: Pick<StyleImageController<BeatWait>, "styleImageElements">;
  readonly composer: Pick<BeatComposer, "mounting" | "ops">;
  readonly timeline: Pick<PresenceTimeline, "retiring">;
  readonly navigator: Pick<LayoutNavigator, "waiting">;
  readonly casts: Pick<CastChannel, "pictureNames">;
}

export interface ScreenStandingPort {
  program(): SparkProgram;
}

const shownAssets = (events: readonly ImageState[] = []): string[] =>
  events.flatMap((event) => (event.control === "show" && event.assets?.length ? event.assets : []));

export class ScreenStanding {
  protected _standing?: StandingScreen;

  protected _ops?: number;

  protected _restoredEdits?: number;

  constructor(
    protected readonly _parts: ScreenStandingParts,
    protected readonly _port: ScreenStandingPort,
  ) {}

  get standing(): StandingScreen | undefined {
    return this._standing;
  }

  get restored(): boolean {
    return this._restoredEdits !== undefined;
  }

  forget(): void {
    this._standing = undefined;
    this._restoredEdits = undefined;
  }

  noteRestored(): void {
    this._restoredEdits = this._parts.tree.screenEdits;
  }

  stand(standing: StandingScreen | undefined): void {
    this._standing = standing;
    this._ops = this._parts.composer.ops;
  }

  screen(): StandingScreen | undefined {
    const { build, tree, composer, timeline, navigator } = this._parts;
    if (build.number === undefined || this._restoredEdits === undefined) {
      return undefined;
    }
    const movable = this.movable();
    return {
      ...(movable ? { movable } : {}),
      build: build.number,
      program: this._port.program(),
      contentOnly:
        tree.screenEdits === this._restoredEdits &&
        timeline.retiring.size === 0 &&
        !navigator.waiting &&
        !composer.mounting,
      pictures: this.restoredPictureNames(),
    };
  }

  standsForLoadedState(): boolean {
    const { store, build, content } = this._parts;
    const movable = this._standing?.movable;
    return (
      movable !== undefined &&
      build.shows(movable.values) &&
      sameValue(movable.state, store.screenState()) &&
      content.layoutsInOpenOrder() &&
      content.restoresFrom(movable.content)
    );
  }

  restoredPictureNames(): string[] {
    const { store, clears, casts } = this._parts;
    const { image, styleImage } = store.state;
    const cleared = new Set(image ? clears.targets() : []);
    return [
      ...Object.entries(image ?? {}).flatMap(([target, events]) => (cleared.has(target) ? [] : shownAssets(events))),
      ...Object.values(styleImage ?? {}).flatMap(({ shows }) => shownAssets(shows)),
      ...casts.pictureNames(),
    ];
  }

  beatOnlyRefusal(): string | null {
    const { build, composer } = this._parts;
    const standing = this._standing;
    if (!standing || standing.build !== build.number) {
      return "unshown";
    }
    if (!standing.contentOnly || composer.ops !== this._ops) {
      return "screen";
    }
    return build.refusal();
  }

  protected movable(): StandingScreen["movable"] {
    const { store, build, tree, styleImages } = this._parts;
    const values = build.keptValues();
    if (!values || styleImages.styleImageElements().length > 0 || tree.listens) {
      return undefined;
    }
    return {
      values,
      state: structuredClone(store.screenState()),
      content: structuredClone(store.contentRecords()),
    };
  }
}
