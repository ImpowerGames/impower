import type { ImageInstruction } from "../../../core/types/Instruction";
import type { WriteImageInstruction } from "../classes/messages/WriteImageMessage";
import type { MorphCoordinator } from "./MorphCoordinator";
import type { ImagePick, PictureResolver } from "./PictureResolver";

type PictureContent = NonNullable<WriteImageInstruction["content"]>;

export function changeContent(
  { pictures, morphs }: { pictures: PictureResolver; morphs: MorphCoordinator },
  content: PictureContent,
  show: ImageInstruction,
  before: ImageInstruction,
): PictureContent {
  return pictures.withPictureLooks(() => {
    const shown = (before.assets ?? []).map((asset) => ({ asset, pick: pictures.imagePick(before, asset) }));
    const images = (show.assets ?? []).filter((asset) => !pictures.getVideoSrcByName(asset));
    const picks = new Map<string, ImagePick | undefined>(images.map((asset) => [asset, pictures.imagePick(show, asset)]));
    const pickOf = (asset: string) => picks.get(asset);
    const morph = morphs.withoutChange(() => morphs.content(images, pickOf, shown));
    const layered = pictures.getLayeredPictures(images, pickOf, shown);
    return {
      ...content,
      ...(morph ? { morph } : {}),
      ...(layered.length > 0 ? { pictures: layered } : {}),
    };
  });
}

export interface PictureShown {
  assets: string[];
  morph?: string;
}

export interface CastPictures {
  ownerOf(asset: string): string;
  shown: ReadonlyMap<string, PictureShown | undefined>;
}

export interface StylePictureHolder {
  target: string;
  shown: PictureShown | undefined;
  pictures: readonly string[];
}

export interface StylePictureChange {
  target: string;
  picture: string;
  before: PictureShown[];
}

export function stylePictureChanges(holders: readonly StylePictureHolder[]): StylePictureChange[] {
  const found = new Map<string, StylePictureChange>();
  for (const { target, shown, pictures } of holders) {
    const showing = shown?.assets.join(" ");
    for (const picture of pictures) {
      if (picture === showing) {
        continue;
      }
      const key = `${target}\n${picture}`;
      const change = found.get(key) ?? { target, picture, before: [] };
      found.set(key, change);
      if (shown && !change.before.some(({ assets }) => assets.join(" ") === showing)) {
        change.before.push(shown);
      }
    }
  }
  return [...found.values()];
}
