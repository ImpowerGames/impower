import { appendResolvedImageSrcs } from "@impower/spark-engine/src/game/modules/assets/resolve/AssetItemResolver";
import { type AssetItem } from "@impower/spark-engine/src/game/modules/assets/types/AssetItem";
import { isLayeredImage } from "@impower/spark-engine/src/game/modules/ui/utils/imageFiles";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { resolveImageReference } from "@impower/sparkdown/src/compiler/utils/resolveImageReference";
import { sortFilteredName } from "@impower/sparkdown/src/compiler/utils/sortFilteredName";
import { resolvePictureLook } from "@impower/sparkdown/src/morph/look";

export const resolveImageItems = (
  { context, morphs }: Pick<SparkProgram, "context" | "morphs">,
  names: Iterable<string>,
): AssetItem[] => {
  const items: AssetItem[] = [];
  const seen = new Set<string>();
  for (const $name of new Set([...names].map(sortFilteredName))) {
    const struct =
      $name === "none" ? undefined : resolveImageReference(context, { $name });
    if (struct) {
      const { rest } = resolvePictureLook(context, morphs, struct);
      appendResolvedImageSrcs(
        rest.map((layer) => layer.src),
        isLayeredImage(rest),
        seen,
        items,
      );
    }
  }
  return items;
};
