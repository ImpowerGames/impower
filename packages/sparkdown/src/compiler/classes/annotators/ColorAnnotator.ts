import { Range } from "@codemirror/state";
import type { SparkdownSyntaxNodeRef } from "../../types/SparkdownSyntaxNodeRef";
import { SparkdownAnnotation } from "../SparkdownAnnotation";
import { SparkdownAnnotator } from "../SparkdownAnnotator";
import { configDefineKind } from "../../utils/defineParts";

export interface ColorInfo {
  possibleColorReference?: boolean;
}

export class ColorAnnotator extends SparkdownAnnotator<
  SparkdownAnnotation<ColorInfo>
> {
  override enter(
    annotations: Range<SparkdownAnnotation<ColorInfo>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): Range<SparkdownAnnotation<ColorInfo>>[] {
    if (nodeRef.name === "Color") {
      annotations.push(
        SparkdownAnnotation.mark({}).range(nodeRef.from, nodeRef.to),
      );
      return annotations;
    }
    if (
      nodeRef.name === "StylingStringIdentifier" ||
      nodeRef.name === "ParameterStringIdentifier" ||
      (QUOTED_CONTENT.has(nodeRef.name) && this.namesColorInConfigDefine(nodeRef))
    ) {
      annotations.push(
        SparkdownAnnotation.mark({ possibleColorReference: true }).range(
          nodeRef.from,
          nodeRef.to,
        ),
      );
      return annotations;
    }
    return annotations;
  }

  private namesColorInConfigDefine(nodeRef: SparkdownSyntaxNodeRef): boolean {
    const text = this.read(nodeRef.from, nodeRef.to) ?? "";
    if (!COLOR_NAME.test(text)) return false;
    const read = (from: number, to: number) => this.read(from, to) ?? "";
    for (let node = nodeRef.node.parent; node; node = node.parent) {
      if (node.name === "LuauDefine") return COLOR_KINDS.has(configDefineKind(node, read) ?? "");
    }
    return false;
  }
}

const QUOTED_CONTENT: ReadonlySet<string> = new Set(["LuauDoubleQuotedString_content", "LuauSingleQuotedString_content"]);

const COLOR_NAME = /^[_\p{L}][_\p{L}0-9]*(?:@[_\p{L}0-9][_\p{L}0-9]*)*$/u;

const COLOR_KINDS: ReadonlySet<string> = new Set(["style", "theme", "animation"]);
