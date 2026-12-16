import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import type { BodyNode } from "../../types/SparkleNode";
import { BUILT_IN_LINE_KINDS, entryTemplateWarnings, templateCallers } from "../../utils/entryTemplates";
import { layoutVariantLimits, unmatchedSpeakers, variantClaimKey, type VariantLimit } from "../../utils/variantLayouts";
import type { DerivedTable, ProjectCheck, ProjectOutcome, ProjectReadView } from "../contracts";
import { SPARKLE_ORDER, SPARKLE_ROOT, WRITTEN_TARGET, type SparkleKind } from "../inputTables";
import { sparkleRecord } from "../projectRecords";
import { SPARKLE_KINDS } from "../tables/layoutElements";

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

const sameLimits = (a: readonly VariantLimit[], b: readonly VariantLimit[]) =>
  a.length === b.length && a.every((limit, i) => limit.node === b[i]!.node && limit.kind === b[i]!.kind && limit.variant === b[i]!.variant);

export const LAYOUT_VARIANT_LIMITS: DerivedTable<string, readonly VariantLimit[]> = {
  name: "layoutVariantLimits",
  compute: (layout, read) => layoutVariantLimits(sparkleRecord(read), layout),
  equal: sameLimits,
};

export const VARIANT_LAYOUTS: ProjectCheck<string> = {
  name: "variant-layouts",
  keys(read) {
    const keys = new Set<string>();
    for (const layout of read.get(SPARKLE_ORDER, "layouts")) {
      for (const limit of read.get(LAYOUT_VARIANT_LIMITS, layout)) keys.add(variantClaimKey(limit.kind, limit.variant));
    }
    return [...keys];
  },
  check(claimKey, read) {
    const layouts: string[] = [];
    const limits: VariantLimit[] = [];
    for (const layout of read.get(SPARKLE_ORDER, "layouts")) {
      for (const limit of read.get(LAYOUT_VARIANT_LIMITS, layout)) {
        if (variantClaimKey(limit.kind, limit.variant) !== claimKey) continue;
        if (!layouts.includes(layout)) layouts.push(layout);
        if (!limits.some((known) => known.node === limit.node)) limits.push(limit);
      }
    }
    if (layouts.length < 2) return [];
    const listed = layouts.map((name) => `\`${name}\``);
    return limits.map(
      (limit): ProjectOutcome => ({
        kind: "diagnostic",
        place: { at: limit.node.props["variant"]! },
        from: 0,
        to: 0,
        code: "variant-layouts",
        severity: DiagnosticSeverity.Warning,
        message: {
          kind: "markdown",
          value: `\`${limit.variant}\` ${limit.kind} lines could open ${listed.slice(0, -1).join(", ")} or ${listed.at(-1)}. Limit only one layout's elements to a variant.`,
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
