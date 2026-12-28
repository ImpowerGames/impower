import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import type { BodyNode, PropValue } from "../../types/sparkleTypes";
import { BUILT_IN_LINE_KINDS, entryTemplateWarnings, templateCallers } from "../../syntax/entryTemplates";
import { report } from "../../diagnostics/defineDiagnostics.ts";
import { componentUseWarnings } from "../../syntax/componentUses";
import { kindPropProblems } from "../../syntax/kindProps";
import { swapPlaceWarnings } from "../../syntax/swapProp";
import { layoutVariantLimits, unmatchedSpeakers, variantClaimKey } from "../../syntax/variantLayouts";
import type { DerivedTable, ProjectCheck, ProjectOutcome, ProjectReadView } from "../contracts";
import { sameStrings, SPARKLE_AUTHORED, SPARKLE_KINDS, SPARKLE_ORDER, SPARKLE_ROOT, WRITTEN_TARGET, type SparkleKind } from "../inputTables";
import { sparkleRecord } from "../projectRecords";
import diagnostics from "./layoutChecks.diagnostics.ts";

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

export const LAYOUT_VARIANT_LIMITS: DerivedTable<string, readonly VariantClaim[]> = {
  name: "layoutVariantLimits",
  compute: (layout, read) =>
    layoutVariantLimits(sparkleRecord(read), layout).map(({ node, kind, variant }) => ({ at: node.props["variant"]!, kind, variant })),
  equal: sameClaims,
};

export const LAYOUT_VARIANT_CLAIMS: DerivedTable<string, readonly string[]> = {
  name: "layoutVariantClaims",
  compute: (layout, read) => [...new Set(read.get(LAYOUT_VARIANT_LIMITS, layout).map((claim) => variantClaimKey(claim.kind, claim.variant)))],
  equal: sameStrings,
};

const authoredLayouts = (read: ProjectReadView): string[] =>
  read.get(SPARKLE_ORDER, "layouts").filter((layout) => read.get(SPARKLE_AUTHORED, ["layouts", layout]));

export const VARIANT_LAYOUTS: ProjectCheck<string> = {
  name: "variant-layouts",
  keys(read) {
    const keys = new Set<string>();
    for (const layout of authoredLayouts(read)) {
      for (const key of read.get(LAYOUT_VARIANT_CLAIMS, layout)) keys.add(key);
    }
    return [...keys];
  },
  check(claimKey, read) {
    const layouts: string[] = [];
    const claims: VariantClaim[] = [];
    for (const layout of authoredLayouts(read)) {
      if (!read.get(LAYOUT_VARIANT_CLAIMS, layout).includes(claimKey)) continue;
      layouts.push(layout);
      for (const claim of read.get(LAYOUT_VARIANT_LIMITS, layout)) {
        if (variantClaimKey(claim.kind, claim.variant) === claimKey && !claims.some((known) => known.at === claim.at)) claims.push(claim);
      }
    }
    if (layouts.length < 2) return [];
    const listed = layouts.map((name) => `\`${name}\``);
    return claims.map(
      (claim): ProjectOutcome => ({
        kind: "diagnostic",
        place: { at: claim.at },
        from: 0,
        to: 0,
        code: "variant-layouts",
        severity: DiagnosticSeverity.Warning,
        message: {
          kind: "markdown",
          value: `\`${claim.variant}\` ${claim.kind} lines could open ${listed.slice(0, -1).join(", ")} or ${listed.at(-1)}. Limit only one layout's elements to a variant.`,
        },
      }),
    );
  },
};

interface LocatedWarning {
  at: object;
  code: string;
  message: string;
}

const outcomeOf = ({ at, code, message }: LocatedWarning): ProjectOutcome => ({
  kind: "diagnostic",
  place: { at },
  from: 0,
  to: 0,
  code,
  severity: DiagnosticSeverity.Warning,
  message: { kind: "markdown", value: message },
});

export const COMPONENT_USES: ProjectCheck<SparkleRootKey> = {
  name: "component-uses",
  keys: sparkleRoots,
  check: (key, read) =>
    componentUseWarnings(rootOf(read, key)?.children, sparkleRecord(read).components).map(outcomeOf),
};

const KIND_PROP_REPORTS = {
  place: diagnostics["kind-prop-place"],
  value: diagnostics["kind-prop-value"],
  cast: diagnostics["kind-prop-cast"],
} as const;

export const KIND_PROPS: ProjectCheck<SparkleRootKey> = {
  name: "kind-props",
  keys: sparkleRoots,
  check: (key, read) =>
    kindPropProblems(rootOf(read, key)?.children, sparkleRecord(read).components ?? {}).map(
      ({ at, problem }): ProjectOutcome => ({
        kind: "diagnostic",
        place: { at },
        from: 0,
        to: 0,
        report: report(KIND_PROP_REPORTS[problem]),
      }),
    ),
};

export const SWAP_PLACES: ProjectCheck<SparkleRootKey> = {
  name: "swap-places",
  keys: sparkleRoots,
  check: (key, read) => swapPlaceWarnings(rootOf(read, key)?.children, sparkleRecord(read).components).map(outcomeOf),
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
    return warnings.map(outcomeOf);
  },
};
