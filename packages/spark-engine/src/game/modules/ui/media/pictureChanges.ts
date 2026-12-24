import type { ImageInstruction } from "../../../core/types/Instruction";
import type { WriteImageInstruction } from "../classes/messages/WriteImageMessage";
import type { ImageState } from "../types/ImageState";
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

export interface StylePictureSource {
  readonly image: { shownIn(events: readonly ImageState[]): PictureShown | undefined };
  stylePictures(): { target: string; picture: string }[];
  styleImageRecords(): { styleImage?: Record<string, { shows?: ImageState[] }> };
  textElements(target: string): { id: string }[];
}

export function stylePictureChanges(
  ui: StylePictureSource,
): { target: string; picture: string; before: PictureShown[] }[] {
  const found = ui.stylePictures();
  const styleImage = found.length > 0 ? ui.styleImageRecords().styleImage : undefined;
  return found.map(({ target, picture }) => {
    const before = new Map<string, PictureShown>();
    for (const element of ui.textElements(target)) {
      const shown = ui.image.shownIn(styleImage?.[element.id]?.shows ?? []);
      if (shown) {
        before.set(shown.assets.join(" "), shown);
      }
    }
    return { target, picture, before: [...before.values()] };
  });
}
