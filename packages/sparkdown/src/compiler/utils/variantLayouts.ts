import type { SparkProgram } from "../types/SparkProgram";
import type { BodyNode, ElementNode, PropValue } from "../types/SparkleNode";
import type { SparkRange } from "../types/SparkRange";
import { controlFlowBodies, foldLayoutTree,walkLayoutTree, type LayoutTreeBranch, type LayoutTreeElement } from "./layoutTree";
import { chooseTemplate, elementNames, isTemplated, TEMPLATE_TAG, type TemplateLabelOf } from "./layoutStreams";
import { propSpan } from "./propSpan";

type Sparkle = SparkProgram["sparkle"];

const OWN_LAYOUTS: ReadonlySet<string> = new Set(["main", "textstream"]);

export interface LineLabels {
  variant?: string;
  speaker?: string;
}

const labelledProp = (node: ElementNode, key: keyof LineLabels): PropValue | undefined =>
  node.tag === TEMPLATE_TAG && Object.hasOwn(node.props ?? {}, key) ? node.props[key] : undefined;

export const limitsVariant = (node: ElementNode): boolean => labelledProp(node, "variant") !== undefined;

export function elementVariant(node: ElementNode): string | undefined {
  const prop = labelledProp(node, "variant");
  return prop?.kind === "literal" && prop.value !== "" ? String(prop.value) : undefined;
}

const writtenLabel = (node: ElementNode, key: keyof LineLabels): string | null | undefined => {
  const prop = labelledProp(node, key);
  if (!prop || (prop.kind === "literal" && prop.value === "")) {
    return undefined;
  }
  return prop.kind === "literal" ? String(prop.value) : null;
};

export const limitsLine = (node: ElementNode): boolean =>
  limitsVariant(node) || labelledProp(node, "speaker") !== undefined;

export { elementNames };

export interface ShowsLineOptions {
  boundShows?: boolean;
  anySpeaker?: boolean;
  labelOf?: TemplateLabelOf;
}

export function showsLine(
  element: LayoutTreeElement,
  kind: string,
  line: LineLabels,
  { boundShows = false, anySpeaker = false, labelOf }: ShowsLineOptions = {},
): boolean {
  if (element.call || element.cast || isTemplated(element.node) || !elementNames(element.node).includes(kind)) {
    return false;
  }
  if (element.template) {
    const { owner, index, components, slots } = element.template;
    const templateLabel: TemplateLabelOf =
      labelOf ??
      ((template, key) => {
        const label = writtenLabel(template, key);
        return label === null ? (boundShows ? line[key] : undefined) : label;
      });
    return chooseTemplate(owner, [kind], line, { anySpeaker, components, caller: slots, labelOf: templateLabel }) === index;
  }
  const shows = (key: keyof LineLabels) => {
    const label = writtenLabel(element.node, key);
    return label === undefined || (label === null ? boundShows : label === line[key]);
  };
  return shows("variant") && (anySpeaker || shows("speaker"));
}

const namedExactly = (element: LayoutTreeElement, kind: string): boolean =>
  !element.template && element.node.tag === kind && (element.node.classes ?? []).length === 0;

function exactReceivers(
  sparkle: Sparkle | undefined,
  layoutName: string,
  kind: string,
  line: LineLabels,
  options: ShowsLineOptions,
  branch?: LayoutTreeBranch,
): () => boolean {
  let found: boolean | undefined;
  return () =>
    (found ??= foldLayoutTree(
      sparkle,
      layoutName,
      (other) => namedExactly(other, kind) && showsLine(other, kind, line, { ...options, boundShows: true }),
      "some",
      branch,
    ));
}

function receivesLine(
  sparkle: Sparkle | undefined,
  layoutName: string,
  kind: string,
  line: LineLabels,
  options: ShowsLineOptions,
  branch?: LayoutTreeBranch,
  also: (element: LayoutTreeElement) => boolean = () => true,
): boolean {
  const exact = exactReceivers(sparkle, layoutName, kind, line, options, branch);
  return foldLayoutTree(
    sparkle,
    layoutName,
    (element) =>
      showsLine(element, kind, line, options) &&
      also(element) &&
      (Boolean(element.template) || namedExactly(element, kind) || !exact()),
    "every",
    branch,
  );
}

export const holdsLine = (
  sparkle: Sparkle | undefined,
  layoutName: string,
  kind: string,
  line: LineLabels,
  branch?: LayoutTreeBranch,
  labelOf?: TemplateLabelOf,
): boolean => receivesLine(sparkle, layoutName, kind, line, labelOf ? { labelOf } : {}, branch);

export const claimsVariantLine = (
  sparkle: Sparkle | undefined,
  layoutName: string,
  kind: string,
  line: LineLabels,
  branch?: LayoutTreeBranch,
  labelOf?: TemplateLabelOf,
): boolean =>
  line.variant !== undefined &&
  receivesLine(
    sparkle,
    layoutName,
    kind,
    line,
    labelOf ? { labelOf } : {},
    branch,
    (element) => elementVariant(variantCarrier(element)) === line.variant,
  );

export const holdsElement = (
  sparkle: Sparkle | undefined,
  layoutName: string,
  names: ReadonlySet<string>,
  outsideCasts = false,
): boolean =>
  foldLayoutTree(
    sparkle,
    layoutName,
    (element) =>
      !element.call &&
      (!outsideCasts || !element.cast) &&
      elementNames(element.node).some((name) => names.has(name)),
    "some",
  );

const variantCarrier = (element: LayoutTreeElement): ElementNode =>
  element.template ? element.template.choice : element.node;

const claimsLine = (element: LayoutTreeElement, kind: string, variant: string): boolean =>
  elementVariant(variantCarrier(element)) === variant && showsLine(element, kind, { variant }, { anySpeaker: true });

export interface VariantLimit {
  node: ElementNode;
  kind: string;
  variant: string;
}

const NOT_LINE_KINDS: ReadonlySet<string> = new Set([
  "character_name",
  "character_parenthetical",
  "choice",
  "choices",
  "text",
  "image",
  "stroke",
  "mask",
  "stream",
  "cast",
  "template",
]);

const limitsBySparkle = new WeakMap<object, Map<string, VariantLimit[]>>();

export function layoutVariantLimits(sparkle: Sparkle | undefined, layoutName: string): VariantLimit[] {
  const layout = sparkle?.layouts?.[layoutName];
  if (!sparkle || !layout || OWN_LAYOUTS.has(layoutName)) {
    return [];
  }
  let cached = limitsBySparkle.get(sparkle);
  if (!cached) {
    cached = new Map();
    limitsBySparkle.set(sparkle, cached);
  }
  const known = cached.get(layoutName);
  if (known) {
    return known;
  }
  const claimOptions: ShowsLineOptions = { anySpeaker: true };
  const exactFor = new Map<string, () => boolean>();
  const exactIn = (kind: string, variant: string) => {
    const key = variantClaimKey(kind, variant);
    let exact = exactFor.get(key);
    if (!exact) {
      exact = exactReceivers(sparkle, layoutName, kind, { variant }, claimOptions);
      exactFor.set(key, exact);
    }
    return exact;
  };
  const found: VariantLimit[] = [];
  walkLayoutTree(sparkle, layoutName, (element) => {
    const node = variantCarrier(element);
    const variant = elementVariant(node);
    if (!variant) {
      return;
    }
    for (const kind of elementNames(element.node)) {
      if (
        !NOT_LINE_KINDS.has(kind) &&
        claimsLine(element, kind, variant) &&
        (Boolean(element.template) || namedExactly(element, kind) || !exactIn(kind, variant)()) &&
        !found.some((limit) => limit.node === node && limit.kind === kind)
      ) {
        found.push({ node, kind, variant });
      }
    }
  });
  const claimed = new Map<string, boolean>();
  const limits = found.filter(({ kind, variant }) => {
    const key = variantClaimKey(kind, variant);
    let held = claimed.get(key);
    if (held === undefined) {
      held = receivesLine(sparkle, layoutName, kind, { variant }, claimOptions, undefined, (element) =>
        claimsLine(element, kind, variant),
      );
      claimed.set(key, held);
    }
    return held;
  });
  cached.set(layoutName, limits);
  return limits;
}

export const variantClaimKey = (kind: string, variant: string) => `${kind}\n${variant}`;

export interface VariantClaim {
  layouts: string[];
  limits: VariantLimit[];
}

export function variantLayoutClaims(sparkle: Sparkle | undefined): Map<string, VariantClaim> {
  const claims = new Map<string, VariantClaim>();
  for (const layout of Object.keys(sparkle?.layouts ?? {})) {
    for (const limit of layoutVariantLimits(sparkle, layout)) {
      const key = variantClaimKey(limit.kind, limit.variant);
      const claim = claims.get(key) ?? { layouts: [], limits: [] };
      if (!claim.layouts.includes(layout)) {
        claim.layouts.push(layout);
      }
      if (!claim.limits.some((known) => known.node === limit.node)) {
        claim.limits.push(limit);
      }
      claims.set(key, claim);
    }
  }
  return new Map([...claims].filter(([, claim]) => claim.layouts.length > 1));
}

export interface UnmatchedSpeaker {
  prop: PropValue;
  name: string;
}

export function unmatchedSpeakers(
  sparkle: Sparkle | undefined,
  characters: Readonly<Record<string, unknown>>,
): UnmatchedSpeaker[] {
  const found: UnmatchedSpeaker[] = [];
  const visit = (nodes: readonly BodyNode[] | undefined) => {
    for (const node of nodes ?? []) {
      if (node.kind === "element") {
        const name = writtenLabel(node, "speaker");
        if (name && !Object.hasOwn(characters, name)) {
          found.push({ prop: node.props["speaker"]!, name });
        }
        visit(node.children);
        visit(node.templates);
      } else if (node.kind === "if" || node.kind === "match" || node.kind === "for") {
        controlFlowBodies(node).forEach(visit);
      } else if (node.kind === "fill") {
        visit(node.children);
      }
    }
  };
  for (const kind of ["layouts", "screens", "components"] as const) {
    for (const root of Object.values(sparkle?.[kind] ?? {})) {
      visit(root.children);
    }
  }
  return found;
}

export const variantLimitSpan =(limit: VariantLimit): SparkRange | undefined =>
  propSpan(limit.node.props["variant"]);

export function variantLayoutKinds(
  sparkle: Sparkle | undefined,
  layout: string,
  variant: string,
): string[] {
  const kinds = layoutVariantLimits(sparkle, layout)
    .filter((limit) => limit.variant === variant)
    .map((limit) => limit.kind);
  return [...new Set(kinds)].filter((kind) => variantLayouts(sparkle, kind, variant)[0] === layout);
}

export function variantLayouts(
  sparkle: Sparkle | undefined,
  kind: string,
  variant: string,
): string[] {
  return Object.keys(sparkle?.layouts ?? {}).filter((layout) =>
    layoutVariantLimits(sparkle, layout).some(
      (limit) => limit.variant === variant && limit.kind === kind,
    ),
  );
}
