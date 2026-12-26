import type { Tree } from "@lezer/common";
import { AstExprFunction, AstStatBlock, AstStatIf, type AstLocal, type AstNode } from "../typecheck/luau/Ast";
import type { Location } from "../typecheck/luau/Location";
import { readDocumentUnits } from "../typecheck/bridge/LuauDocumentChecker";
import { LuauDocumentCache } from "../typecheck/bridge/luauDocumentCache";
import type { NameRange } from "./luauNames";
import type { UnreadLinesReader } from "./unreadLines";
import { getDocumentLintFacts, type DocumentLintFacts } from "./luauLintFacts";
import {
  AlternatorArms,
  completeFunctions,
  definedFunctions,
  Offsets,
  readToEnd,
  typeOnlyFunctions,
  type GlobalShadowCandidate,
  type LuauLint,
  type LuauScriptLints,
} from "./luauLintSupport";
import {
  lintDuplicateConditions,
  lintExpressionPrecedence,
  lintForRanges,
  lintIntegerParsing,
  lintStdlibCalls,
  lintTableLiterals,
} from "./luauExpressionLints";
import {
  lintDuplicateFunctions,
  lintDuplicateLocals,
  lintImplicitReturns,
  lintLocalShadows,
  lintPlaceholderReads,
  lintStatementLayout,
  lintUnbalancedAssignments,
  lintUninitializedLocals,
  lintUnreachable,
  type DefineMemberReading,
  type LintedFunction,
  lintUnusedLocals,
} from "./luauScopeLints";
import { readStoryArms } from "./storyArms";

export { indexProgramNames } from "./luauNames";
export {
  LUAU_LINT_CODES,
  type DuplicateFunctionReference,
  type GlobalShadowCandidate,
  type GlobalShadowReference,
  type LuauLint,
  type LuauLintCode,
  type LuauScriptLints,
  type TopLevelMemberDefinition,
} from "./luauLintSupport";
export {
  duplicateGlobalMemberMessage,
  lintBuiltinGlobalWrites,
  lintDuplicateGlobalMembers,
  lintGlobalShadows,
  lintGlobalsUsedAsLocals,
  lintUnusedGlobalFunctions,
} from "./luauProgramLints";

interface ScriptLintRun {
  tree: Tree;
  text: string;
  facts: DocumentLintFacts;
  out: LuauLint[];
  sameLines: Set<number>;
  globalShadows: GlobalShadowCandidate[];
  published: (local: AstLocal) => boolean;
  flowParameter: (offsets: Offsets, local: AstLocal) => boolean;
  unsure: (range: NameRange) => boolean;
  members: DefineMemberReading[];
  arms: AlternatorArms;
}

function lintFunctionsIn(run: ScriptLintRun, functions: AstExprFunction[], offsets: Offsets, errors: readonly { location: Location }[]): void {
  for (const fn of functions) {
    const isBroken = () => [...errors, ...run.arms.errorsAt(offsets)].some((error) => fn.location.overlaps(error.location));
    const linted: LintedFunction = { fn, tree: run.tree, text: run.text, offsets, arms: run.arms };
    lintUnusedLocals(linted, run.out, isBroken, run.members.filter((member) => member.expr !== fn));
    lintLocalShadows(linted, run.out, run.globalShadows, run.published);
    if (typeOnlyFunctions.has(fn)) continue;
    const broken = isBroken();
    lintPlaceholderReads(linted, run.out);
    lintUninitializedLocals(linted, run.out, broken);
    lintUnreachable(fn, offsets, run.out, run.arms);
    if (!broken) lintImplicitReturns(fn, offsets, run.out, run.arms);
  }
}

function lintStatementExpressions(
  run: ScriptLintRun,
  node: AstNode,
  offsets: Offsets,
  errors: readonly { location: Location }[],
  narrative?: (stat: AstStatIf) => boolean,
  localNames?: ReadonlySet<string>,
): void {
  lintDuplicateConditions(node, offsets, run.out, narrative);
  lintForRanges(node, offsets, run.out);
  lintExpressionPrecedence(node, offsets, run.out, errors);
  lintIntegerParsing(node, run.text, offsets, run.out, errors);
  lintTableLiterals(node, offsets, run.out, errors);
  lintStdlibCalls(node, run.text, offsets, run.out, errors, localNames);
}

function lintStatements(run: ScriptLintRun, root: AstNode, offsets: Offsets, unitErrors: readonly { location: Location }[], plainNamesCovered?: AstStatBlock): void {
  const errors = [...unitErrors, ...run.arms.errorsAt(offsets)];
  lintStatementLayout(root, offsets, run.out, errors, run.sameLines, run.arms);
  lintDuplicateFunctions(root, offsets, run.out, errors, run.facts.names.uncertainNames, run.arms, plainNamesCovered);
  lintDuplicateLocals(root, offsets, run.out, errors, run.published, run.flowParameter, run.arms);
  lintUnbalancedAssignments(root, run.text, offsets, run.out, run.unsure, run.arms);
}

export function collectLuauLints(
  tree: Tree,
  read: (from: number, to: number) => string,
  { luauFile = false, cache, unreadLines }: { luauFile?: boolean; cache?: LuauDocumentCache; unreadLines?: UnreadLinesReader } = {},
): LuauScriptLints {
  const docCache = cache ?? new LuauDocumentCache();
  const text = read(0, tree.length);
  const starts = docCache.lineIndex(text).starts;
  const units = readDocumentUnits(tree, text, luauFile, docCache);
  const facts = getDocumentLintFacts(tree, text, starts, units, docCache, unreadLines);
  const declaredLocals = new Set(facts.names.declarations.map((d) => d.local));
  const documentOffsets = new Offsets(starts, undefined);
  const arms = new AlternatorArms();
  const run: ScriptLintRun = {
    tree,
    text,
    facts,
    out: [],
    sameLines: new Set(),
    globalShadows: [],
    published: (local) => local.isConst && !declaredLocals.has(local) && !arms.locals.has(local),
    flowParameter: (offsets, local) => facts.parameterStarts.has(offsets.of(local.location.begin)),
    unsure: (range) => [...facts.errorLines, ...facts.misreadStatements].some((at) => range.from < at.to && at.from < range.to),
    members: [
      ...facts.outside.filter((reading) => reading.method).map(({ expr }) => ({ expr, offsets: documentOffsets, method: true })),
      ...facts.defineValues.map((expr) => ({ expr, offsets: documentOffsets, method: false })),
    ],
    arms,
  };
  for (const unit of [units.prelude, ...units.flows]) {
    const offsets = new Offsets(starts, unit.lines);
    const narrative = (stat: AstStatIf) => facts.narrativeIfs.has(offsets.of(stat.location.begin));
    lintFunctionsIn(run, definedFunctions(unit), offsets, unit.errors);
    lintStatements(run, unit.root, offsets, unit.errors, unit === units.prelude ? unit.root : undefined);
    for (const source of unit.statements) lintStatementExpressions(run, source.statement, offsets, unit.errors, narrative);
  }
  const localNames = new Set(facts.names.declarations.map((d) => d.name));
  for (const { block, errors } of readStoryArms(tree, text, docCache)) {
    const offsets = new Offsets(starts, undefined);
    const inArm: ScriptLintRun = {
      ...run,
      unsure: (range) => block.body.some((stat) => {
        const at = offsets.range(stat.location);
        return range.from < at.to && at.from < range.to && !readToEnd(stat);
      }),
    };
    const functions: AstExprFunction[] = [];
    completeFunctions(block, functions);
    arms.addStoryArm(block, functions, offsets, errors);
    lintFunctionsIn(inArm, functions, offsets, []);
    lintStatements(inArm, block, offsets, []);
    const narrative = (stat: AstStatIf) => facts.narrativeIfs.has(offsets.of(stat.location.begin));
    lintStatementExpressions(inArm, block, offsets, errors, narrative, localNames);
  }
  for (const { expr, statements, errors, ignored } of facts.outside) {
    if (ignored) continue;
    const read = statements && expr instanceof AstExprFunction ? expr.body : expr;
    const first = read instanceof AstStatBlock ? read.body[0] ?? read : read;
    const start = documentOffsets.of(first.location.begin);
    if (arms.isInStoryArm(start)) continue;
    if (!arms.isLintedAt(start)) {
      const functions: AstExprFunction[] = [];
      completeFunctions(read, functions);
      lintFunctionsIn(run, functions, documentOffsets, errors);
      lintStatements(run, expr, documentOffsets, errors);
    }
    lintStatementExpressions(run, expr, documentOffsets, errors, undefined, localNames);
  }
  const order = (a: NameRange, b: NameRange) => a.from - b.from || a.to - b.to;
  return {
    lints: run.out.sort(order),
    names: facts.names,
    roots: facts.roots,
    globalShadows: run.globalShadows.sort(order),
    uncertainGlobalUses: run.arms.localUses.size ? new Set([...facts.uncertainGlobalUses, ...run.arms.localUses]) : facts.uncertainGlobalUses,
    outermostLocals: facts.outermostLocals,
    mentionsUnplaced: facts.mentionsUnplaced,
    mentionsUnplacedVariable: facts.mentionsUnplacedVariable,
    misreadStatements: facts.misreadStatements,
    topLevelMembers: facts.topLevelMembers,
  };
}
