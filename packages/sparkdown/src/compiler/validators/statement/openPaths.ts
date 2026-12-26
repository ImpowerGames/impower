import { LayoutVerb } from "../../../../language/sparkdown.layout-verbs";
import { readSourceDirective, type DirectiveWord, type SourceDirective } from "../../syntax/directives";
import { openDirective } from "../../syntax/slotLists";
import { DiagnosticSeverity, type ListedLayoutData } from "../../types/diagnosticTypes";
import type { NodeView, Outcome, ProjectReadView, StatementValidator } from "../contracts";
import { SPARKLE_DECLARED } from "../inputTables";
import { LAYOUTS_SHOWN_IN } from "../tables/layoutTrees";
import { LAYOUT_LIST, LAYOUT_PATHS_TO, LAYOUTS_LISTING } from "../tables/slotLists";
import { viewReader } from "../viewReader";

export const OPEN_PATH_CODE = "open-path";

export const LISTED_LAYOUT_CODE = "listed-layout";

const report = ({ from, to }: DirectiveWord, code: string, value: string, data?: ListedLayoutData): Outcome => ({
  kind: "diagnostic",
  from,
  to,
  code,
  severity: DiagnosticSeverity.Warning,
  message: { kind: "markdown", value },
  ...(data ? { data } : {}),
});

const unlistedSteps = (target: DirectiveWord, path: readonly DirectiveWord[], read: ProjectReadView): Outcome[] => {
  const layout = (name: string) => read.get(SPARKLE_DECLARED, ["layouts", name]);
  const declared = (name: string) => layout(name) || read.get(SPARKLE_DECLARED, ["screens", name]);
  return path.flatMap((step, index): Outcome[] => {
    const outer = (path[index - 1] ?? target).text;
    return !declared(outer) || !layout(step.text) || read.get(LAYOUTS_SHOWN_IN, outer).includes(step.text)
      ? []
      : [report(step, OPEN_PATH_CODE, `\`${outer}\` does not list \`${step.text}\` in its slot`)];
  });
};

const closeAdvice = (name: string, path: readonly string[], read: ProjectReadView): string => {
  const [outermost] = path;
  const around = path.slice(0, -1);
  const outer = around.at(-1)!;
  const other = read.get(LAYOUT_LIST, outer).find((entry) => entry !== name);
  if (!other) return `close \`${outermost}\``;
  const another = outer === outermost ? "another of its layouts" : `another layout in \`${outer}\``;
  return `close \`${outermost}\`, or open ${another}, as \`${openDirective([...around, other])}\``;
};

const listedTarget = (
  node: NodeView,
  { control, names, path: steps = [], from, to }: SourceDirective,
  target: DirectiveWord,
  read: ProjectReadView,
): Outcome[] => {
  const paths = read.get(LAYOUTS_LISTING, target.text).length > 0 ? read.get(LAYOUT_PATHS_TO, target.text) : [];
  const [path] = paths;
  if (!path) return [];
  const shows = `\`${target.text}\` shows inside \`${path.at(-2)}\``;
  if (control?.text === LayoutVerb.close) {
    return [report(target, LISTED_LAYOUT_CODE, `${shows}: ${closeAdvice(target.text, path, read)}`)];
  }
  const text = viewReader(node);
  const written = openDirective([...path, ...steps.map((step) => step.text)]);
  const message = `${shows}: open it by its path, as \`${written}\``;
  if (names.length > 0) return [report(target, LISTED_LAYOUT_CODE, message)];
  return [
    report(target, LISTED_LAYOUT_CODE, message, {
      listedLayout: {
        paths: paths.map((steps) => [...steps]),
        before: text(from, target.from),
        after: text(target.to, to).trimEnd(),
      },
      expect: target.text,
    }),
  ];
};

export const OPEN_PATHS: StatementValidator<NodeView> = {
  name: "open-paths",
  items: { nodes: ["ImageCommand"] },
  check(node, read) {
    const directive = readSourceDirective(node, viewReader(node));
    const target = directive?.target;
    if (directive?.kind !== "layout" || !target) return [];
    const verb = directive.control?.text;
    return [
      ...(verb === LayoutVerb.open || verb === LayoutVerb.close ? listedTarget(node, directive, target, read) : []),
      ...unlistedSteps(target, directive.path ?? [], read),
    ];
  },
};
