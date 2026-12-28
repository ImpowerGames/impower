import { LayoutVerb } from "../../../../language/sparkdown.layout-verbs";
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { directiveClauseWords, readSourceDirective, type DirectiveWord, type SourceDirective } from "../../syntax/directives";
import { openDirective } from "../../syntax/slotLists";
import type { ListedLayoutData } from "../../types/diagnosticTypes";
import type { NodeView, Outcome, ProjectReadView, StatementValidator } from "../contracts";
import { SPARKLE_DECLARED } from "../inputTables";
import { directiveIsWellFormed } from "../syntax/directiveForm";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { LAYOUT_LIST, LAYOUT_PATHS_TO, LAYOUTS_LISTING } from "../tables/slotLists";
import { viewReader } from "../viewReader";
import diagnostics from "./openPaths.diagnostics.ts";

const showsIn = (outer: DirectiveWord, step: DirectiveWord, read: ProjectReadView): boolean =>
  read.get(LAYOUT_LIST, outer.text).includes(step.text);

const unlistedSteps = (target: DirectiveWord, path: readonly DirectiveWord[], read: ProjectReadView): Outcome[] => {
  const layout = (name: string) => read.get(SPARKLE_DECLARED, ["layouts", name]);
  return path.flatMap((step, index): Outcome[] => {
    const outer = path[index - 1] ?? target;
    return !layout(outer.text) || !layout(step.text) || showsIn(outer, step, read)
      ? []
      : [validationDiagnostic(report(diagnostics["open-path"], { layout_outer: outer.text, layout: step.text }), step.from, step.to)];
  });
};

const closeReport = (layout: string, path: readonly string[], read: ProjectReadView): Reported => {
  const around = path.slice(0, -1);
  const outermost = around[0]!;
  const outer = around.at(-1)!;
  const places = { layout, layout_outer: outer, layout_outermost: outermost };
  const other = read.get(LAYOUT_LIST, outer).find((entry) => entry !== layout);
  if (!other) return report(diagnostics["close-of-listed-layout"], places);
  const entry = diagnostics[outer === outermost ? "close-of-listed-layout-with-other" : "close-of-listed-layout-with-other-inside"];
  return report(entry, { ...places, directive: openDirective([...around, other]) });
};

const everyWordIsRead = (directive: SourceDirective): boolean =>
  directive.words.length === 2 + (directive.path ?? []).length * 2 + directiveClauseWords(directive).length;

const listedTarget = (
  node: NodeView,
  directive: SourceDirective,
  target: DirectiveWord,
  read: ProjectReadView,
): Outcome[] => {
  const { control, path: steps = [], from, to } = directive;
  const paths = read.get(LAYOUTS_LISTING, target.text).length > 0 ? read.get(LAYOUT_PATHS_TO, target.text) : [];
  const [path] = paths;
  if (!path) return [];
  if (control?.text === LayoutVerb.close) {
    return [validationDiagnostic(closeReport(target.text, path, read), target.from, target.to)];
  }
  const text = viewReader(node);
  const wrong = steps.findIndex((step, index) => !showsIn(steps[index - 1] ?? target, step, read));
  const kept = wrong < 0 ? steps : steps.slice(0, wrong);
  const written = openDirective([...path, ...kept.map((step) => step.text)]);
  const listed = validationDiagnostic(report(diagnostics["listed-layout"], { layout: target.text, layout_outer: path.at(-2)!, directive: written }), target.from, target.to);
  if (kept !== steps || !everyWordIsRead(directive) || !directiveIsWellFormed(node)) {
    return [listed];
  }
  const data: ListedLayoutData = {
    listedLayout: {
      paths: paths.map((names) => [...names]),
      before: text(from, target.from),
      after: text(target.to, to).trimEnd(),
    },
    expect: target.text,
  };
  return [{ ...listed, data }];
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
