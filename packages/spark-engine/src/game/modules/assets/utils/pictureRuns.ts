import { type SceneImageWrite } from "@impower/sparkdown/src/compiler/types";
import { type LineBeat } from "./loadingBeats";

export interface PictureBefore {
  assets: string[];
  morph?: string;
}

export interface CastPictures {
  ownerOf(asset: string): string;
  shown: ReadonlyMap<string, PictureBefore | undefined>;
}

export interface PicturesShown {
  shown(target: string): { assets: string[]; at?: string; morph?: string } | undefined;
  inCast(target: string): CastPictures | undefined;
}

export interface PictureRun {
  target: string;
  assets: string[];
  speaker?: string;
  morph?: string;
  before?: readonly (PictureBefore | undefined)[];
  distance: number;
  scope: Scope;
  framings: string[];
  effects: SceneImageWrite[];
}

export interface PredictedBeat {
  beat: LineBeat;
  scope: Scope;
  distance: number;
  next?: boolean;
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((name, index) => name === b[index]);

export type Scope = readonly (readonly [number, number])[];

export const within = (inner: Scope, outer: Scope): boolean =>
  outer.length <= inner.length &&
  outer.every(
    ([decision, arm], index) =>
      inner[index]![0] === decision && inner[index]![1] === arm,
  );

export const reachable = (a: Scope, b: Scope): boolean => {
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    const [decisionA, armA] = a[index]!;
    const [decisionB, armB] = b[index]!;
    if (decisionA !== decisionB) {
      return true;
    }
    if (armA !== armB) {
      return false;
    }
  }
  return true;
};

function applyHideWrite(
  target: string,
  standing: readonly PictureRun[],
  scope: Scope,
  write: SceneImageWrite,
  open: Map<string, PictureRun[]>,
): void {
  if (write.with?.length || write.using) {
    for (const run of standing) {
      if (reachable(run.scope, scope)) {
        run.effects.push(write);
      }
    }
  }
  open.set(
    target,
    standing.filter((run) => !within(run.scope, scope)),
  );
}

function recordFramingsAndEffects(
  touched: readonly PictureRun[],
  write: SceneImageWrite,
): void {
  const travels = !(write.animate && write.image?.length);
  for (const run of touched) {
    if (travels) {
      if (write.at) {
        run.framings.push(write.at);
      }
      if (write.to) {
        run.framings.push(write.to);
      }
    }
    if (write.with?.length || write.using) {
      run.effects.push(write);
    }
  }
}

const samePicture = (a: PictureBefore, b: PictureBefore) => a.morph === b.morph && same(a.assets, b.assets);

interface Standing {
  picture?: PictureBefore;
  scope: Scope;
}

class PicturesStanding {
  protected readonly _pictures: PicturesShown;

  protected readonly _targets = new Map<string, { ownerOf: (asset: string) => string; owners: Map<string, Standing[]> }>();

  protected readonly _hidden: { owner: string; scope: Scope }[] = [];

  constructor(pictures: PicturesShown) {
    this._pictures = pictures;
  }

  protected at(target: string) {
    let held = this._targets.get(target);
    if (!held) {
      const cast = this._pictures.inCast(target);
      const shown = cast?.shown ?? new Map([["", this._pictures.shown(target)]]);
      const owners = new Map([...shown].map(([owner, picture]) => [owner, [{ picture, scope: [] }] as Standing[]]));
      held = { ownerOf: cast?.ownerOf ?? (() => ""), owners };
      this._targets.set(target, held);
      if (cast) {
        for (const { owner, scope } of this._hidden) {
          this.empty(owners, owner, scope);
        }
      }
    }
    return held;
  }

  protected empty(owners: Map<string, Standing[]>, owner: string, scope: Scope): void {
    const standing = owners.get(owner);
    if (standing) {
      owners.set(owner, [...standing.filter((run) => !within(run.scope, scope)), { scope }]);
    }
  }

  hide(target: string, scope: Scope): void {
    const { owners } = this.at(target);
    for (const owner of owners.keys()) {
      this.empty(owners, owner, scope);
    }
    for (const held of this._targets.values()) {
      this.empty(held.owners, target, scope);
    }
    this._hidden.push({ owner: target, scope });
  }

  show(target: string, { assets, morph }: PictureBefore, scope: Scope): (PictureBefore | undefined)[] {
    const { ownerOf, owners } = this.at(target);
    const owner = ownerOf(assets[0]!);
    const standing = owners.get(owner) ?? [{ scope: [] }];
    owners.set(owner, [...standing.filter((run) => !within(run.scope, scope)), { picture: { assets, morph }, scope }]);
    return standing.map(({ picture }) => picture);
  }
}

export function pictureRuns(
  beats: readonly PredictedBeat[],
  pictures: PicturesShown,
  fallback: string | undefined,
): PictureRun[] {
  const runs: PictureRun[] = [];
  const open = new Map<string, PictureRun[]>();
  const seeded = new Set<string>();
  const standing = new PicturesStanding(pictures);
  const seed = (target: string) => {
    if (seeded.has(target)) {
      return;
    }
    seeded.add(target);
    const current = pictures.shown(target);
    if (current) {
      const run: PictureRun = {
        target,
        assets: current.assets,
        morph: current.morph,
        distance: 0,
        scope: [],
        framings: current.at ? [current.at] : [],
        effects: [],
      };
      runs.push(run);
      open.set(target, [run]);
    }
  };
  for (const { beat, scope, distance, next } of beats) {
    for (const write of beat.writes ?? []) {
      const target = write.target ?? fallback;
      if (!target) {
        continue;
      }
      seed(target);
      const shown = open.get(target) ?? [];
      if (write.hide) {
        standing.hide(target, scope);
        applyHideWrite(target, shown, scope, write, open);
        continue;
      }
      let touched = shown.filter((run) => reachable(run.scope, scope));
      if (write.image?.length) {
        const image = write.image;
        const picture = { assets: image, morph: write.morph };
        const kept = touched.find((run) => samePicture(run, picture));
        const before = write.animate ? [] : standing.show(target, picture, scope);
        const changed = before.filter((shown) => shown && !samePicture(shown, picture));
        if (kept && !(next && changed.length > 0)) {
          touched = [kept];
        } else {
          const run: PictureRun = {
            target,
            assets: image,
            morph: write.morph,
            before: !next ? [] : kept ? changed : before,
            distance,
            scope,
            framings: [],
            effects: [],
          };
          runs.push(run);
          open.set(target, [
            ...(write.animate
              ? shown
              : shown.filter((run) => !within(run.scope, scope))),
            run,
          ]);
          touched = [run];
        }
      }
      recordFramingsAndEffects(touched, write);
    }
  }
  return runs;
}
