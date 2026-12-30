import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import type { RecencyEntry } from "../classes/RecencySet";
import { SceneTracker, type SceneTransition } from "../classes/SceneTracker";
import type { ProgramView } from "../program/ProgramView";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";
import { sceneArrivals } from "../utils/sceneArrivals";
import { sceneTops, type SceneTop, type SceneTops } from "../utils/sceneTops";
import type { StoryPositions } from "../utils/storyPositions";

export interface SceneHost {
  readonly observes: boolean;
  readonly recordsArrivals: boolean;
  readonly positions: Pick<
    StoryPositions,
    "current" | "next" | "resumes" | "scene" | "stack"
  >;
  entered(transition: SceneTransition): void;
  arrived(scene: string): void;
}

const bindsAt = ({ address: first, lastBinding }: SceneTop, address: ProgramAddress): boolean =>
  lastBinding !== null && address >= first && address < lastBinding;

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

  protected _tops: { root: ProgramRoot; tops: SceneTops } | null = null;

  protected _entering: string | null = null;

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
    this.forgetEntering();
  }

  forgetEntering(): void {
    this._entering = null;
  }

  arrivals(): readonly ProgramAddress[] {
    return [
      ...(this._host.observes ? this.announcements() : []),
      ...(this._host.recordsArrivals ? this.arrivalStops() : []),
    ];
  }

  protected announcements(): readonly ProgramAddress[] {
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

  protected arrivalStops(): readonly ProgramAddress[] {
    const entering = this.entering();
    return [
      ...this.sceneTops().jumps,
      ...(entering ? [entering.lastBinding ?? entering.address] : []),
    ];
  }

  jumpedAmong(executed: Iterable<RecencyEntry>): boolean {
    const { jumps } = this.sceneTops();
    for (const entry of executed) {
      if (typeof entry === "number" && jumps.has(entry)) {
        return true;
      }
    }
    return false;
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

  protected sceneTops(): SceneTops {
    const root = this._view.root;
    if (this._tops?.root !== root) {
      this._tops = { root, tops: sceneTops(root) };
    }
    return this._tops.tops;
  }

  protected entering(): SceneTop | undefined {
    return this._entering === null ? undefined : this.sceneTops().byScene.get(this._entering);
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

  observePassed(address: ProgramAddress): void {
    this.observe(address);
    this.observeArrival(address);
  }

  protected observeArrival(address: ProgramAddress): void {
    if (!this._host.recordsArrivals) {
      return;
    }
    const entering = this.entering();
    if (entering?.lastBinding === address) {
      this._entering = null;
      this._host.arrived(entering.scene);
      return;
    }
    const { byAddress, jumps } = this.sceneTops();
    const next = jumps.has(address) ? this._host.positions.next() : undefined;
    const top = next === undefined ? undefined : byAddress.get(next);
    if (top) {
      this._entering = top.scene;
      if (top.lastBinding === null) {
        this._host.arrived(top.scene);
      }
    } else if (!entering || !bindsAt(entering, address)) {
      this._entering = null;
    }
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
