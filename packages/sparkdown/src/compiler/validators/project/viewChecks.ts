import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import type { BodyNode, PropValue } from "../../types/sparkleTypes";
import { BUILT_IN_LINE_KINDS, entryTemplateWarnings, templateCallers } from "../../syntax/entryTemplates";
import { viewVariantLimits, unmatchedSpeakers, variantClaimKey } from "../../syntax/variantViews";
import type { DerivedTable, ProjectCheck, ProjectOutcome, ProjectReadView } from "../contracts";
import { sameStrings, SPARKLE_KINDS, SPARKLE_ORDER, SPARKLE_ROOT, WRITTEN_TARGET, type SparkleKind } from "../inputTables";
import { sparkleRecord } from "../projectRecords";

export type SparkleRootKey = readonly [kind: SparkleKind, name: string];

const sparkleRoots = (read: ProjectReadView): SparkleRootKey[] =>
  SPARKLE_KINDS.flatMap((kind) => read.get(SPARKLE_ORDER, kind).map((name): SparkleRootKey => [kind, name]));

const rootOf = (read: ProjectReadView, [kind, name]: SparkleRootKey) =>
  read.get(SPARKLE_ROOT, [kind, name]) as { children?: readonly BodyNode[] } | undefined;

export const SPEAKER_NAMES: ProjectCheck<SparkleRootKey> = {
  name: "speaker-names",
  keys: sparkleRoots,
  check: (key, read) =>
    unmatchedSpeakers(rootOf(read, key)?.children, (name) => read.has("character", name)).map(
      ({ prop, name }): ProjectOutcome => ({
        kind: "diagnostic",
        place: { at: prop, word: name },
        from: 0,
        to: 0,
        code: "speaker-name",
        severity: DiagnosticSeverity.Warning,
        message: { kind: "markdown", value: `No character is named \`${name}\`.` },
      }),
    ),
};

export interface VariantClaim {
  at: PropValue;
  kind: string;
  variant: string;
}

const sameClaims = (a: readonly VariantClaim[], b: readonly VariantClaim[]) =>
  a.length === b.length && a.every((claim, i) => claim.at === b[i]!.at && claim.kind === b[i]!.kind && claim.variant === b[i]!.variant);

export const VIEW_VARIANT_LIMITS: DerivedTable<string, readonly VariantClaim[]> = {
  name: "viewVariantLimits",
  compute: (view, read) =>
    viewVariantLimits(sparkleRecord(read), view).map(({ node, kind, variant }) => ({ at: node.props["variant"]!, kind, variant })),
  equal: sameClaims,
};

export const VIEW_VARIANT_CLAIMS: DerivedTable<string, readonly string[]> = {
  name: "viewVariantClaims",
  compute: (view, read) => [...new Set(read.get(VIEW_VARIANT_LIMITS, view).map((claim) => variantClaimKey(claim.kind, claim.variant)))],
  equal: sameStrings,
};

export const VARIANT_VIEWS: ProjectCheck<string> = {
  name: "variant-views",
  keys(read) {
    const keys = new Set<string>();
    for (const view of read.get(SPARKLE_ORDER, "views")) {
      for (const key of read.get(VIEW_VARIANT_CLAIMS, view)) keys.add(key);
    }
    return [...keys];
  },
  check(claimKey, read) {
    const views: string[] = [];
    const claims: VariantClaim[] = [];
    for (const view of read.get(SPARKLE_ORDER, "views")) {
      if (!read.get(VIEW_VARIANT_CLAIMS, view).includes(claimKey)) continue;
      views.push(view);
      for (const claim of read.get(VIEW_VARIANT_LIMITS, view)) {
        if (variantClaimKey(claim.kind, claim.variant) === claimKey && !claims.some((known) => known.at === claim.at)) claims.push(claim);
      }
    }
    if (views.length < 2) return [];
    const listed = views.map((name) => `\`${name}\``);
    return claims.map(
      (claim): ProjectOutcome => ({
        kind: "diagnostic",
        place: { at: claim.at },
        from: 0,
        to: 0,
        code: "variant-views",
        severity: DiagnosticSeverity.Warning,
        message: {
          kind: "markdown",
          value: `\`${claim.variant}\` ${claim.kind} lines could open ${listed.slice(0, -1).join(", ")} or ${listed.at(-1)}. Limit only one layout's elements to a variant.`,
        },
      }),
    );
  },
};

export const ENTRY_TEMPLATES: ProjectCheck<SparkleRootKey> = {
  name: "entry-templates",
  keys: sparkleRoots,
  check(key, read) {
    const sparkle = sparkleRecord(read);
    const root = rootOf(read, key);
    const warnings = entryTemplateWarnings(
      { name: key[1], ...(root?.children ? { children: root.children } : {}) },
      {
        components: sparkle.components,
        takesKind: (kind) => BUILT_IN_LINE_KINDS.includes(kind) || read.get(WRITTEN_TARGET, kind),
        callersOf: templateCallers(sparkle),
      },
    );
    return warnings.map(
      (warning): ProjectOutcome => ({
        kind: "diagnostic",
        place: { at: warning.at },
        from: 0,
        to: 0,
        code: warning.code,
        severity: DiagnosticSeverity.Warning,
        message: { kind: "markdown", value: warning.message },
      }),
    );
  },
};
