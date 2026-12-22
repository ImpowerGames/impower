import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import { SceneTracker, type SceneTransition } from "../classes/SceneTracker";
import type { ProgramView } from "../program/ProgramView";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import { sceneArrivals } from "../utils/sceneArrivals";
import type { StoryPositions } from "../utils/storyPositions";

export interface SceneHost {
  readonly observes: boolean;
  readonly positions: Pick<
    StoryPositions,
    "current" | "next" | "resumes" | "scene" | "stack"
  >;
  entered(transition: SceneTransition): void;
}

export class SceneObserver {
  protected readonly _view: ProgramView;

  protected readonly _host: SceneHost;

  protected readonly _tracker: SceneTracker;
  get tracker(): SceneTracker {
    return this._tracker;
  }

  protected _arrivals: {
    root: ProgramRoot;
    byScene: ReadonlyMap<string, ReadonlySet<ProgramAddress>>;
  } | null = null;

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

  arrivals(): readonly ProgramAddress[] {
    if (!this._host.observes) {
      return [];
    }
    const { positions } = this._host;
    const next = positions.next();
    const places = next === undefined ? positions.resumes() : [...positions.resumes(), next];
    const addresses = places.filter((address) =>
      this.announces(this._view.sceneOf(address)),
    );
    for (const [scene, entries] of this.arrivalsByScene()) {
      if (this.announces(scene)) {
        addresses.push(...entries);
      }
    }
    return addresses;
  }

  protected announces(scene: string | null): boolean {
    return !this._view.sceneMapSettled || this.isElsewhere(scene);
  }

  protected arrivalsByScene(): ReadonlyMap<string, ReadonlySet<ProgramAddress>> {
    const root = this._view.root;
    if (this._arrivals?.root !== root) {
      this._arrivals = { root, byScene: sceneArrivals(root) };
    }
    return this._arrivals.byScene;
  }

  protected isElsewhere(scene: string | null): boolean {
    return (
      scene !== null &&
      scene !== this._tracker.current &&
      !this._view.isFunctionFlow(scene)
    );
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
