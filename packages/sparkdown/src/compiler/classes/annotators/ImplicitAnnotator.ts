import { Range } from "@codemirror/state";
import { SparkdownAnnotation } from "../SparkdownAnnotation";
import { SparkdownAnnotator } from "../SparkdownAnnotator";
import type { SparkdownSyntaxNodeRef } from "../../types/SparkdownSyntaxNodeRef";
import { readSourceDirective } from "../../utils/readDirective";
import { readStylePictureProp } from "../../utils/stylePictureProp";

export class ImplicitAnnotator extends SparkdownAnnotator<
  SparkdownAnnotation<string>
> {
  override enter(
    annotations: Range<SparkdownAnnotation<string>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): Range<SparkdownAnnotation<string>>[] {
    if (nodeRef.name === "ImageCommand") {
      const directive = readSourceDirective(nodeRef, (from, to) => this.read(from, to));
      for (const name of directive?.names ?? []) {
        if (name.text.includes(":")) {
          annotations.push(SparkdownAnnotation.mark("filtered_image").range(name.from, name.to));
        }
      }
    }
    if (nodeRef.name === "LuauStructBlockProperty" || nodeRef.name === "LuauSparklePropAttribute" || nodeRef.name === "LuauSparkleElement") {
      const prop = readStylePictureProp(nodeRef.node, (from, to) => this.read(from, to));
      if (prop?.property === "image" && prop.value?.text.includes(":")) {
        annotations.push(SparkdownAnnotation.mark("filtered_image").range(prop.value.from, prop.value.to));
      }
    }
    return annotations;
  }
}
