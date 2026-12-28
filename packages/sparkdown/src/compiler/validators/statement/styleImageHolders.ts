import { report } from "../../diagnostics/defineDiagnostics.ts";
import { readStylePictureProps } from "../../documents/stylePictureProp";
import type { NodeView, StatementValidator } from "../contracts";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { SUBJECT_HOLDS_IMAGE } from "../tables/layoutTrees";
import { statementReader } from "../viewReader";
import diagnostics from "./styleImageHolders.diagnostics.ts";

const imageProps = (node: NodeView, text: (from: number, to: number) => string) =>
  readStylePictureProps(node, text).filter((prop) => prop.property === "image");

export const STYLE_IMAGE_HOLDERS: StatementValidator<NodeView> = {
  name: "style-image-values",
  items: { nodes: ["LuauDefine"] },
  check(node, read) {
    const text = statementReader(node);
    for (let above = node.parent; above; above = above.parent) {
      if (above.name === "LuauDefine" && imageProps(above, text).length > 0) return [];
    }
    return imageProps(node, text)
      .flatMap((prop) =>
        (prop.targets ?? [])
          .filter((target) => read.get(SUBJECT_HOLDS_IMAGE, target) === false)
          .map((target) => validationDiagnostic(report(diagnostics["style-image-holder"], { target }), prop.key.from, prop.key.to)),
      );
  },
};
