import type { Instructions } from "../../../core/types/Instructions";
import { ownEntry } from "../../../core/utils/ownEntry";
import type { ImageState } from "../types/ImageState";

type PictureBeat = Pick<Instructions, "image" | "extended">;

export const targetName = (target: string): string => target.split("#")[0]!;

export const targetsNamed = (image: Readonly<Record<string, unknown>> | undefined, names: readonly string[]): string[] =>
  Object.keys(image ?? {}).filter((target) => names.includes(targetName(target)));

export class ClearedPictures {
  restored = false;

  constructor(
    readonly pictures: Record<string, ImageState[]>,
    readonly styleShows: Record<string, Record<string, ImageState[]>>,
  ) {}

  forget(target: string): void {
    delete this.pictures[target];
    delete this.styleShows[target];
  }

  names(beat: PictureBeat, playing: boolean, kept: readonly string[] = []): string[] {
    return this.keptTargets(beat, playing, kept).flatMap((target) =>
      (ownEntry(this.pictures, target) ?? []).flatMap((event) => (event.control !== "hide" && event.assets) || []),
    );
  }

  keptTargets(beat: PictureBeat, playing: boolean, kept: readonly string[] = []): string[] {
    const image = beat.image ?? {};
    const written = new Set(Object.keys(image).map(targetName));
    const replaces = (target: string) =>
      ownEntry(image, target)?.some((event) => event.control === "show" && event.assets?.length);
    const targets = new Set([...Object.keys(this.pictures), ...Object.keys(this.styleShows)]);
    return [...targets].filter(
      (target) =>
        (beat.extended || written.has(targetName(target)) || kept.includes(targetName(target))) &&
        (playing || !(replaces(target) || replaces(targetName(target)))),
    );
  }
}
