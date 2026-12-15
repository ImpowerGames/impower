import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import { readStylePictureProps, stylePictureTargets } from "../../utils/stylePictureProp";
import type { NodeView, Outcome, StatementValidator } from "../contracts";
import { SUBJECT_HOLDS_IMAGE } from "../tables/layoutTrees";
import { statementReader } from "../viewReader";

export const STYLE_IMAGE_HOLDER_CODE = "style-image-holder";

const imageProps = (node: NodeView, text: (from: number, to: number) => string) =>
  readStylePictureProps(node, text).filter((prop) => prop.property === "image");

export const STYLE_IMAGE_HOLDERS: StatementValidator<NodeView> = {
  name: "style-image-values",
  items: { nodes: ["LuauStructBlockProperty", "LuauDefine"] },
  check(node, read) {
    const text = statementReader(node);
    for (let above = node.parent; above; above = above.parent) {
      if (above.name === "LuauStructBlockProperty") return [];
      if (above.name === "LuauDefine" && imageProps(above, text).length > 0) return [];
    }
    return imageProps(node, text)
      .flatMap((prop) =>
        (prop.targets ?? stylePictureTargets(node, text))
          .filter((target) => read.get(SUBJECT_HOLDS_IMAGE, target) === false)
          .map(
            (target): Outcome => ({
              kind: "diagnostic",
              from: prop.key.from,
              to: prop.key.to,
              code: STYLE_IMAGE_HOLDER_CODE,
              severity: DiagnosticSeverity.Warning,
              message: { kind: "markdown", value: `\`${target}\` has no \`image\` to show a picture in.` },
            }),
          ),
      );
  },
};
