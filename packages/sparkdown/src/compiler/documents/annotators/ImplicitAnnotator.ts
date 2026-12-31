import { Range } from "@codemirror/state";
import { SparkdownAnnotation } from "../SparkdownAnnotation";
import { SparkdownAnnotator } from "../SparkdownAnnotator";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import { readSourceDirective } from "../../syntax/directives";
import { pictureReferenceParts } from "../../syntax/luauTreeHelpers";
import { readStylePictureProps, STYLE_PICTURE_HOSTS } from "../stylePictureProp";

export class ImplicitAnnotator extends SparkdownAnnotator<
  SparkdownAnnotation<string>
> {
  override enter(
    annotations: Range<SparkdownAnnotation<string>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): Range<SparkdownAnnotation<string>>[] {
    if (nodeRef.name === "ImageCommand") {
      const directive = readSourceDirective(nodeRef, (from, to) => this.read(from, to));
      for (const name of directive && directive.kind !== "layout" ? directive.names : []) {
        if (name.text.includes(":")) {
          annotations.push(SparkdownAnnotation.mark("filteredimage").range(name.from, name.to));
        }
      }
    }
    const picture = pictureReferenceParts(nodeRef.node);
    if (picture) {
      annotations.push(SparkdownAnnotation.mark("filteredimage").range(picture.name.from, picture.optionsEnd));
    }
    if (STYLE_PICTURE_HOSTS.has(nodeRef.name)) {
      for (const prop of readStylePictureProps(nodeRef.node, (from, to) => this.read(from, to))) {
        const declares = prop.value?.reference ? prop.inline : prop.property === "image";
        if (declares && prop.value?.text.includes(":")) {
          annotations.push(SparkdownAnnotation.mark("filteredimage").range(prop.value.from, prop.value.to));
        }
      }
    }
    return annotations;
  }
}
