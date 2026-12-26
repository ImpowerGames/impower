import { readSourceDirective } from "../../syntax/directives";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import type { NodeView, Outcome, StatementValidator } from "../contracts";
import { SPARKLE_NAMES } from "../inputTables";
import { LAYOUTS_SHOWN_IN } from "../tables/layoutTrees";
import { viewReader } from "../viewReader";

export const OPEN_PATH_CODE = "open-path";

export const OPEN_PATHS: StatementValidator<NodeView> = {
  name: "open-paths",
  items: { nodes: ["ImageCommand"] },
  check(node, read) {
    const { target, path } = readSourceDirective(node, viewReader(node)) ?? {};
    if (!target || !path) return [];
    const layouts = read.get(SPARKLE_NAMES, "layouts");
    const declared = (name: string) => layouts.includes(name) || read.get(SPARKLE_NAMES, "screens").includes(name);
    return path.flatMap((step, index): Outcome[] => {
      const outer = (path[index - 1] ?? target).text;
      if (!declared(outer) || !layouts.includes(step.text) || read.get(LAYOUTS_SHOWN_IN, outer).includes(step.text)) {
        return [];
      }
      return [
        {
          kind: "diagnostic",
          from: step.from,
          to: step.to,
          code: OPEN_PATH_CODE,
          severity: DiagnosticSeverity.Warning,
          message: { kind: "markdown", value: `\`${outer}\` does not list \`${step.text}\` in its slot` },
        },
      ];
    });
  },
};
