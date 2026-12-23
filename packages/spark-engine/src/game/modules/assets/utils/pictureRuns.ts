import {
  type SceneBeat,
  type SceneImageWrite,
} from "@impower/sparkdown/src/compiler/types";

export interface PictureRun {
  target: string;
  assets: string[];
  speaker?: string;
  morph?: string;
  distance: number;
  scope: Scope;
  framings: string[];
  effects: SceneImageWrite[];
}

export interface PredictedBeat {
  beat: SceneBeat;
  distance: number;
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((name, index) => name === b[index]);

type Scope = readonly (readonly [number, number])[];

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

export function pictureRuns(
  beats: readonly PredictedBeat[],
  shown: (target: string) => { assets: string[]; at?: string; morph?: string } | undefined,
  fallback: string | undefined,
): PictureRun[] {
  const runs: PictureRun[] = [];
  const open = new Map<string, PictureRun[]>();
  const seeded = new Set<string>();
  const seed = (target: string) => {
    if (seeded.has(target)) {
      return;
    }
    seeded.add(target);
    const current = shown(target);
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
  for (const { beat, distance } of beats) {
    const scope = beat.scope ?? [];
    for (const write of beat.writes ?? []) {
      const target = write.target ?? fallback;
      if (!target) {
        continue;
      }
      seed(target);
      const standing = open.get(target) ?? [];
      if (write.hide) {
        applyHideWrite(target, standing, scope, write, open);
        continue;
      }
      let touched = standing.filter((run) => reachable(run.scope, scope));
      if (write.image?.length) {
        const image = write.image;
        const kept = touched.find(
          (run) => run.morph === write.morph && same(run.assets, image),
        );
        if (kept) {
          touched = [kept];
        } else {
          const run: PictureRun = {
            target,
            assets: image,
            morph: write.morph,
            distance,
            scope,
            framings: [],
            effects: [],
          };
          runs.push(run);
          open.set(target, [
            ...(write.animate
              ? standing
              : standing.filter((run) => !within(run.scope, scope))),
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
