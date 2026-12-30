import type { SourceSpan, StructSource } from "../lower/define/structSource";
import { morphRequirements } from "./bindMorph";
import { MORPH_POLICY_FIELDS, parseMorphPartner } from "./morphSchema";
import type { MorphIssue } from "./readMorphBody";
import {
  ALLOWED,
  HOME,
  POLICY_VOCABULARY,
  depthFormProblem,
  depthProblem,
  describeValue,
  edgeLabels,
  has,
  isRecord,
  keyframeStates,
  partnerEdgeProblem,
  partnerFormProblem,
  quoteValues,
  spreadProblem,
  type MorphDeclaration,
  type MorphValidationContext,
  type Span,
  type Where,
} from "./morphValidationRules";
import {
  validateOwnClips,
  validateOwnConditions,
  validateOwnKeyframes,
  validateOwnLayers,
  validateOwnPaints,
  validateOwnReplay,
  validateOwnRest,
  validateOwnTiming,
} from "./validateMorphBody";
import { isUnread, posesUnread as readsUnreadPoses, startUnread as readsUnreadStart, unreadFields } from "./unreadFields";
import {
  validateDefaultFlag,
  validateEffectiveBlendMethods,
  validateEffectiveKeyframes,
  validateEffectiveReplay,
  validateEffectiveTiming,
  validateInheritedPaints,
  validateInheritedPolicies,
  validateInheritedRest,
} from "./validateMorphEffective";
import type { MorphProblem } from "../syntax/morphPoseStates";

export type { MorphDeclaration };

function createValidationContext(decl: MorphDeclaration, issues: MorphIssue[]): MorphValidationContext {
  const { sources } = decl.own;
  const driven = keyframeStates(decl.effective["keyframes"]);
  const edges = edgeLabels(decl.effective);
  const start = morphRequirements(decl.effective).start;
  const unreadSpans = unreadFields(decl.own.struct, sources).map((field) => field.span);
  const posesUnread = readsUnreadPoses(decl.unread);
  const startUnread = readsUnreadStart(decl.unread);
  const unread = (...path: string[]) => isUnread(decl.unread, ...path);
  const push = (span: Span | undefined | null, ...[problem, severity = "error"]: MorphProblem) => {
    const at = span ?? decl.name;
    if (unreadSpans.some(({ from, to }) => from <= at.from && at.to <= to)) return;
    issues.push({ from: at.from, to: at.to, ...(typeof problem === "string" ? { message: problem, severity } : { report: problem }) });
  };
  const src = (obj: unknown): StructSource | undefined => (obj && typeof obj === "object" ? sources.get(obj) : undefined);
  const keySpan = (obj: unknown, key: string): SourceSpan | undefined => src(obj)?.keys.get(key) ?? src(obj)?.lines.get(key);
  const valueSpan = (obj: unknown, key: string): SourceSpan | undefined => src(obj)?.values.get(key) ?? src(obj)?.lines.get(key);
  const lineSpan = (obj: unknown): SourceSpan | undefined => src(obj)?.line;
  const writtenAsVariable = (obj: unknown, key: string): boolean =>
    isRecord(obj) && !Object.hasOwn(obj, key) && src(obj)?.values.get(key) !== undefined;
  const unreadIn = (obj: unknown, ...keys: string[]): boolean =>
    src(obj)?.unread?.some(({ key }) => keys.length === 0 || key === undefined || keys.includes(key)) ?? false;
  const checkFields = (obj: Record<string, unknown>, where: Where, ignore: (key: string) => boolean = () => false) => {
    for (const key of Object.keys(obj)) {
      if (ALLOWED[where].includes(key) || ignore(key)) continue;
      const span = keySpan(obj, key);
      if (key === "option" && where === "container") push(span, "Use `state` to choose an attribute state: `state = \"closed\"`.");
      else if (HOME[key]) push(span, `\`${key}\` belongs ${HOME[key]}.`);
      else push(span, `Unknown morph field \`${key}\`.`);
    }
  };
  const checkPolicy = (obj: Record<string, unknown>) => {
    for (const field of MORPH_POLICY_FIELDS) {
      if (!(field in obj)) continue;
      const value = obj[field];
      const vocab = POLICY_VOCABULARY[field];
      const problem =
        field === "spread"
          ? spreadProblem(value)
          : vocab
            ? has(vocab, value)
              ? null
              : `${describeValue(value)} is not a \`${field}\`. Use ${quoteValues(vocab)}.`
            : posesUnread
              ? depthFormProblem(value)
              : depthProblem(value, driven);
      if (problem) push(valueSpan(obj, field), problem);
    }
  };
  const checkPartner = (label: string, policy: Record<string, unknown>) => {
    const value = policy["partner"];
    if (unreadIn(value)) return;
    const list = Array.isArray(value) ? value : undefined;
    const itemSpan = (i: number) => (list ? (src(list)?.itemValues[i] ?? src(list)?.items[i]) : valueSpan(policy, "partner"));
    const problem = partnerFormProblem(value);
    if (problem) {
      push(problem.item === undefined ? keySpan(policy, "partner") : itemSpan(problem.item), problem.message);
      return;
    }
    if (edges.has(label) && !unread("clips")) {
      push(keySpan(policy, "partner"), partnerEdgeProblem(label));
      return;
    }
    const labels = parseMorphPartner(value)!;
    if (labels.every((l) => l === label)) {
      push(itemSpan(0), `\`partner\` names only \`${label}\` itself, which pairs by name just as leaving \`partner\` out does.`, "warning");
    }
    labels.forEach((l, i) => {
      if (labels.indexOf(l) < i) push(itemSpan(i), `\`${l}\` is listed twice in \`partner\`; its first mention sets its rank.`, "warning");
    });
  };
  return { decl, driven, edges, start, push, src, keySpan, valueSpan, lineSpan, writtenAsVariable, posesUnread, startUnread, unread, unreadIn, checkFields, checkPolicy, checkPartner };
}

function validateOwnBody(ctx: MorphValidationContext): void {
  const own = ctx.decl.own.struct;
  ctx.checkFields(own, "root");
  ctx.checkPolicy(own);
  validateOwnLayers(ctx);
  validateOwnTiming(ctx);
  validateOwnReplay(ctx);
  validateOwnKeyframes(ctx);
  validateOwnClips(ctx);
  validateOwnPaints(ctx);
  validateOwnConditions(ctx);
  validateOwnRest(ctx);
}

export function validateMorphDefaults(decl: MorphDeclaration): MorphIssue[] {
  const issues: MorphIssue[] = [...decl.own.issues];
  validateOwnBody(createValidationContext(decl, issues));
  return issues;
}

export function validateGivenMorph(decl: MorphDeclaration): MorphIssue[] {
  const issues: MorphIssue[] = [...decl.own.issues];
  const ctx = { ...createValidationContext(decl, issues), checkFields: () => {} };
  validateOwnBody(ctx);
  validateDefaultFlag(ctx);
  return issues;
}

export function validateMorphDeclaration(decl: MorphDeclaration): MorphIssue[] {
  const issues: MorphIssue[] = [...decl.own.issues];
  const ctx = createValidationContext(decl, issues);
  validateOwnBody(ctx);
  validateInheritedRest(ctx);
  validateEffectiveKeyframes(ctx);
  validateEffectiveBlendMethods(ctx);
  validateInheritedPolicies(ctx);
  validateInheritedPaints(ctx);
  validateEffectiveTiming(ctx);
  validateEffectiveReplay(ctx);
  validateDefaultFlag(ctx);
  return issues;
}
