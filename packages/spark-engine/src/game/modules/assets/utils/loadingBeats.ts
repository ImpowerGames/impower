import {
  type SceneAssets,
  type SceneBeat,
} from "@impower/sparkdown/src/compiler/types";

export type LineBeat = Omit<SceneBeat, "address">;

const memo = new WeakMap<readonly SceneBeat[], SceneBeat[]>();

export const loads = (beat: LineBeat): boolean =>
  Boolean(beat.image || beat.audio || beat.layouts || beat.loads);

export function loadingBeats(entry: Pick<SceneAssets, "beats">): SceneBeat[] {
  const beats = entry.beats;
  let loading = memo.get(beats);
  if (!loading) {
    loading = beats.every(loads) ? beats : beats.filter(loads);
    memo.set(beats, loading);
  }
  return loading;
}

export const showsText = (beat: LineBeat): boolean => beat.text === true;

const shownMemo = new WeakMap<readonly SceneBeat[], number[]>();

export function shownIndex(beats: readonly SceneBeat[]): number[] {
  let shown = shownMemo.get(beats);
  if (!shown) {
    shown = [];
    let count = 0;
    for (const beat of beats) {
      shown.push(count);
      if (showsText(beat)) {
        count += 1;
      }
    }
    shownMemo.set(beats, shown);
  }
  return shown;
}

export function shownCount(beats: readonly SceneBeat[]): number {
  const last = beats.length - 1;
  return last < 0
    ? 0
    : shownIndex(beats)[last]! + (showsText(beats[last]!) ? 1 : 0);
}
