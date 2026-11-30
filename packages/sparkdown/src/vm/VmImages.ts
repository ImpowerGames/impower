import type { ProgramAddress } from "../compiler/types/ProgramAddress";
import type { Done, Failed } from "./Failed";

export type ImageId = number;

export type ImageKind = "keyframe" | "delta";

export type ImagePlacement = "translated" | "exact";

export interface BeatRecord {
  readonly image: ImageId;
  readonly waited: boolean;
  readonly rewindFloor: boolean;
  readonly decisionsFixed: boolean;
  readonly decisions: readonly ProgramAddress[];
}

export type RestoreFailure =
  | { readonly kind: "staleImage" }
  | { readonly kind: "unplaced"; readonly flow: string | null };

export type LoadImageFailure =
  | { readonly kind: "staleImage" }
  | { readonly kind: "unloadable" };

export interface VmImages {
  capture(kind: ImageKind): ImageId;
  captureBeat(kind: ImageKind): ImageId;
  canRestore(image: ImageId, placement?: ImagePlacement): boolean;
  restore(
    image: ImageId,
    placement?: ImagePlacement,
  ): Done | Failed<RestoreFailure>;
  loadImage(image: ImageId): Done | Failed<LoadImageFailure>;
  releaseImage(image: ImageId): void;
  imageNeeds(image: ImageId): readonly ImageId[] | null;
  imagesSize(images: readonly ImageId[]): number | null;
  history(): readonly BeatRecord[];
}
