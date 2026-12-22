import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import { SceneTracker, type SceneTransition } from "../classes/SceneTracker";
import type { ProgramView } from "../program/ProgramView";
import type { StoryPositions } from "../utils/storyPositions";

export interface SceneHost {
  readonly observes: boolean;
  readonly positions: Pick<StoryPositions, "current" | "scene" | "stack">;
  entered(transition: SceneTransition): void;
}

export class SceneObserver {
  protected readonly _view: ProgramView;

  protected readonly _host: SceneHost;

  protected readonly _tracker: SceneTracker;
  get tracker(): SceneTracker {
    return this._tracker;
  }

  constructor(view: ProgramView, host: SceneHost) {
    this._view = view;
    this._host = host;
    this._tracker = new SceneTracker((flow) => view.isFunctionFlow(flow));
  }

  get current(): string | null {
    return this._tracker.current;
  }

  reset(): void {
    this._tracker.reset();
  }

  observe(address: ProgramAddress | null | undefined): void {
    this.observeAt(address, this._view.sceneOf(address));
  }

  observeStanding(): void {
    const address = this._host.positions.current();
    this.observeAt(
      address,
      this._view.sceneOf(address) ?? this._host.positions.scene() ?? null,
    );
  }

  protected observeAt(
    address: ProgramAddress | null | undefined,
    scene: string | null,
  ): void {
    if (!this._host.observes) {
      return;
    }
    if (this._view.settleSceneMap(address)) {
      this._tracker.reset();
    }
    if (
      scene === this._tracker.current ||
      (scene && this._view.isFunctionFlow(scene))
    ) {
      return;
    }
    const transition = this._tracker.observe(scene, this.callStackScenes());
    if (transition) {
      this._host.entered(transition);
    }
  }

  protected callStackScenes(): string[] {
    const scenes: string[] = [];
    for (const address of this._host.positions.stack()) {
      const scene = this._view.sceneOf(address);
      if (scene) {
        scenes.push(scene);
      }
    }
    return scenes;
  }
}
