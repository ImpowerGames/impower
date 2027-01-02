import { type SceneImageWrite } from "@impower/sparkdown/src/compiler/types";
import { type LineBeat } from "./loadingBeats";

export interface PictureBefore {
  assets: string[];
  morph?: string;
}

export interface PicturePlace {
  key: string;
  owner: string;
  shown: PictureBefore | undefined;
}

export interface PicturesShown {
  shown(target: string): { assets: string[]; at?: string; morph?: string } | undefined;
  standing(target: string, asset: string): readonly PicturePlace[];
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
  certain?: boolean;
  gathered?: boolean;
}

const CHANGE_LINES_AHEAD = 8;

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((name, index) => name === b[index]);

export type Scope = readonly (readonly [number, number])[];

export const within = (inner: Scope, outer: Scope): boolean =>
  outer.length <= inner.length &&
  outer.every(
    ([decision, arm], index) =>
      inner[index]![0] === decision && inner[index]![1] === arm,
  );

const isLoopBody = (arm: number): boolean => arm < 0;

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
    if (isLoopBody(armA)) {
      return true;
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

const replaced = (standing: readonly Standing[], by: Standing): Standing[] => [
  ...standing.filter((run) => !within(run.scope, by.scope)),
  by,
];

class PicturesStanding {
  protected readonly _pictures: PicturesShown;

  protected readonly _places = new Map<string, { standing: Standing[]; hides: number }>();

  protected readonly _hides: { target: string; scope: Scope }[] = [];

  constructor(pictures: PicturesShown) {
    this._pictures = pictures;
  }

  hide(target: string, scope: Scope): void {
    this._hides.push({ target, scope });
  }

  show(target: string, picture: PictureBefore, scope: Scope): (PictureBefore | undefined)[] {
    return this._pictures.standing(target, picture.assets[0]!).flatMap(({ key, owner, shown }) => {
      const id = `${target}\n${key}\n${owner}`;
      const place = this._places.get(id) ?? { standing: [{ picture: shown, scope: [] }], hides: 0 };
      const standing = this._hides
        .slice(place.hides)
        .filter((hide) => hide.target === target || hide.target === owner)
        .reduce(replaced, place.standing);
      this._places.set(id, { standing: replaced(standing, { picture, scope }), hides: this._hides.length });
      return standing.map((run) => run.picture);
    });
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
  for (const { beat, scope, distance, certain, gathered } of beats) {
    const changes = gathered || (certain && distance <= CHANGE_LINES_AHEAD);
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
        const changed = before.filter((shown) => !shown || !samePicture(shown, picture));
        if (kept && (!changes || changed.length === 0)) {
          touched = [kept];
        } else {
          const run: PictureRun = {
            target,
            assets: image,
            morph: write.morph,
            before: changes ? changed : [],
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
