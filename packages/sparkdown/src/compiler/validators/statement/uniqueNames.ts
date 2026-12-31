import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { lineNumber, report, type LineNumber, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { amendKeywordNode } from "../../syntax/amendSyntax";
import { isBuiltInLineKind, TEMPLATE_TAG } from "../../syntax/contentKinds";
import { ancestorMatching, findChildByName } from "../../syntax/cstTraversal";
import { nodeNameSet } from "../../syntax/ruleNames";
import { DECLARED_NAME_KINDS, isBuiltinElement, namesNoClass, namesNoComponent, namesNoElement, type DeclaredNameKind } from "../../syntax/uniqueNames";
import type { FactPlace, GroupOutcome, GroupValidator, NodeView, ProjectReadView, StatementValidator } from "../contracts";
import { BUILTIN_ENTRY } from "../inputTables";
import { validationDiagnostic } from "../syntax/validationOutcome";
import { NAME_KINDS } from "../tables/nameKinds";
import diagnostics from "./uniqueNames.diagnostics.ts";

export const UNIQUE_NAME_CODES: ReadonlySet<string> = new Set(Object.keys(diagnostics));

const UNKNOWN_AMEND_TARGETS = ["amend-target", "amend-target-with-match"] as const;

export interface NameUse {
  use: DeclaredNameKind | "element" | "class";
  amends?: true;
  from: number;
  to: number;
}

const TREES: ReadonlySet<string> = nodeNameSet(["LuauLayout", "LuauComponent"]);

const isElementPart = ({ name }: NodeView): boolean => name === "LuauSparkleElement" || name === "LuauSparkleElementContinuation";

const CLASSLESS_TAGS: ReadonlySet<string> = new Set(["slot", "fill"]);

const tagOfClass = (node: NodeView): string | undefined => {
  let part = node.parent;
  while (part && !isElementPart(part)) part = part.parent;
  while (part?.name === "LuauSparkleElementContinuation") {
    do part = part.prevSibling;
    while (part && !isElementPart(part));
  }
  const begin = part && findChildByName(part, "LuauSparkleElement_begin");
  return begin ? getDescendent("LuauSparkleEntryElementName", begin)?.text() : undefined;
};

const namedOrClassed = (node: NodeView, name: string): "element" | "class" | undefined => {
  if (node.name === "LuauSparkleElementName") return isBuiltInLineKind(name) ? undefined : "element";
  const tag = tagOfClass(node);
  if (tag === TEMPLATE_TAG && isBuiltInLineKind(name)) return undefined;
  return tag !== undefined && CLASSLESS_TAGS.has(tag) ? undefined : "class";
};

export const NAME_USES: StatementValidator<NodeView, NameUse> = {
  name: "name-uses",
  items: { nodes: ["LuauLayout", "LuauComponent", "LuauSparkleElementName", "LuauSparkleClassName"] },
  check(node, _read, emit) {
    if (!TREES.has(node.name)) {
      const name = node.text().trim();
      const tree = ancestorMatching(node, TREES, Infinity) as NodeView | null;
      const use = tree && !tree.parent ? namedOrClassed(node, name) : undefined;
      if (use) emit(name, { use, from: node.from, to: node.to });
      return [];
    }
    const nameNode = getDescendent("LuauDefineName", node);
    if (node.parent || !nameNode) return [];
    emit(nameNode.text().trim(), {
      use: node.name === "LuauLayout" ? "layout" : "component",
      ...(amendKeywordNode(node) ? { amends: true } : {}),
      from: nameNode.from,
      to: nameNode.to,
    });
    return [];
  },
};

type DeclaredUse = NameUse & { use: DeclaredNameKind };

const isDeclared = (fact: NameUse | undefined): fact is DeclaredUse => fact?.use === "layout" || fact?.use === "component";

const declares =
  (name: string) =>
  (fact: NameUse | undefined): fact is DeclaredUse =>
    isDeclared(fact) && !fact.amends && !(fact.use === "component" && namesNoComponent(name));

interface Taken {
  kind: DeclaredNameKind;
  at?: FactPlace;
}

interface Where {
  line: LineNumber;
  path?: string;
}

const whereOf = (at: FactPlace, here: FactPlace): Where => ({
  line: lineNumber(at.line + 1),
  ...(at.uri === here.uri ? {} : { path: at.path ?? at.uri }),
});

function declarationReport(name: string, { use: kind, amends }: DeclaredUse, taken: Taken | undefined, read: ProjectReadView, here: () => FactPlace): Reported | undefined {
  if (isBuiltinElement(name)) {
    if (kind === "layout") return report(diagnostics["layout-named-after-element"], { name });
    return report(diagnostics[amends ? "replaced-builtin-element" : "declared-builtin-element"], { name });
  }
  const kinds = read.get(NAME_KINDS, name);
  if (kinds.includes("target")) return report(diagnostics["declared-name-of-target"], { name, kind });
  if (kinds.includes("keyword")) return report(diagnostics["declared-name-of-keyword"], { name, kind });
  if (!taken || taken.kind === kind) return undefined;
  const values = { name, kind, kind_taken: taken.kind };
  if (!taken.at) return report(diagnostics["declared-name-of-builtin"], values);
  const { line, path } = whereOf(taken.at, here());
  return path === undefined
    ? report(diagnostics["declared-name-in-use"], { ...values, line })
    : report(diagnostics["declared-name-in-use-in-other-file"], { ...values, line, path });
}

function elementReport(name: string, { at }: Taken, here: () => FactPlace): Reported {
  if (!at) return report(diagnostics["element-name-of-builtin-layout"], { name });
  const { line, path } = whereOf(at, here());
  return path === undefined
    ? report(diagnostics["element-name-in-use"], { name, line })
    : report(diagnostics["element-name-in-use-in-other-file"], { name, line, path });
}

function classReport(name: string, taken: Taken | undefined, read: ProjectReadView, here: () => FactPlace): Reported | undefined {
  if (isBuiltinElement(name)) return report(diagnostics["class-name-of-element"], { name });
  if (read.get(NAME_KINDS, name).includes("target")) return report(diagnostics["class-name-of-target"], { name });
  if (!taken) return undefined;
  const values = { name, kind_taken: taken.kind };
  if (!taken.at) return report(diagnostics["class-name-of-builtin"], values);
  const { line, path } = whereOf(taken.at, here());
  return path === undefined
    ? report(diagnostics["class-name-in-use"], { ...values, line })
    : report(diagnostics["class-name-in-use-in-other-file"], { ...values, line, path });
}

export const UNIQUE_NAMES: GroupValidator<NameUse> = {
  name: "unique-names",
  facts: NAME_USES,
  suppresses: UNKNOWN_AMEND_TARGETS,
  check(name, facts, read, place) {
    const builtin = DECLARED_NAME_KINDS.find((kind) => read.get(BUILTIN_ENTRY, [kind, name]));
    const isDeclaration = declares(name);
    const firstDeclared = facts.findIndex(isDeclaration);
    const first = facts[firstDeclared];
    const taken = (): Taken | undefined => {
      if (builtin) return { kind: builtin };
      return isDeclaration(first) ? { kind: first.use, at: place(firstDeclared, first.from) } : undefined;
    };
    const reportOf = (fact: NameUse, here: () => FactPlace): Reported | undefined => {
      if (isDeclared(fact)) return declarationReport(name, fact, taken(), read, here);
      if (fact.use === "class") return namesNoClass(read.get(NAME_KINDS, name)) ? classReport(name, taken(), read, here) : undefined;
      const layout = namesNoElement(read.get(NAME_KINDS, name)) ? taken() : undefined;
      return layout && elementReport(name, layout, here);
    };
    return facts.flatMap((fact, i): GroupOutcome[] => {
      const { use, amends, from, to } = fact;
      const declaration = isDeclared(fact) ? facts.findIndex((other) => other.use === use && isDeclaration(other)) : -1;
      if (declaration !== -1 && declaration !== i) return [];
      const reported = reportOf(fact, () => place(i, from));
      if (!reported) return [];
      const unknown = amends ? UNKNOWN_AMEND_TARGETS.map((code): GroupOutcome => ({ kind: "suppress", from, to, code, fact: i })) : [];
      return [{ ...validationDiagnostic(reported, from, to), fact: i }, ...unknown];
    });
  },
};
