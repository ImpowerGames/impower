import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { ImageCompositeCache, ImageCompositeOptions, ImagePick } from "@impower/sparkdown/src/compiler/syntax";
import type { PictureLook } from "@impower/sparkdown/src/morph/look";

export const createImageCompositeOptions = (workspace: {
  imageCompositeCache?: ImageCompositeCache;
  getFileBytes(uri: string): Promise<string | undefined>;
  morphRestRender(context: SparkProgram["context"], struct: any, pick?: string): Promise<string | undefined>;
  morphShownLayers(context: SparkProgram["context"], struct: any, pick?: ImagePick): ReturnType<NonNullable<ImageCompositeOptions["shownLayers"]>>;
  morphLook(context: SparkProgram["context"], struct: any, pick?: ImagePick): PictureLook;
}): ImageCompositeOptions => ({
  cache: workspace.imageCompositeCache,
  readFileBytes: (uri) => workspace.getFileBytes(uri),
  morphRest: (context, struct, pick) => workspace.morphRestRender(context, struct, pick),
  shownLayers: (context, struct, pick) => workspace.morphShownLayers(context, struct, pick),
  look: (context, struct, pick) => workspace.morphLook(context, struct, pick),
});
