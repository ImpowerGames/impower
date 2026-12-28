import {
  buildApertures,
  morphScale,
  morphSubpaths,
  pairShapes,
  type BendTrack,
  type EdgeTrack,
  type LabelledShape,
  type MorphResult,
  type Point,
  type Subpath,
  type SubpathMorph,
} from "@impower/spark-morph/src/index";
import {
  decodeSVGSource,
  evaluateAttributeVisibility,
  filterSVGAttributes,
  normalizeSVGAttributeNames,
  type AttributeSelection,
} from "../attributes";
import { bindVariant, morphRequirements, poseSelection } from "../compiler/morph/bindMorph";
import { MORPH_DEPTH_REST, parseMorphDepth, parseMorphQualifiedState } from "../compiler/morph/morphSchema";
import {
  applySubpaths,
  invert,
  isIdentity,
  multiply,
  parseTransform,
  type Affine,
} from "./affine";
import { readEntryColor } from "./color";
import { gradientCopy, gradientNumbers, gradientsMatch, readGradient } from "./gradient";
import { hashText } from "./hash";
import { own, table } from "./own";
import { contourOverlapsItself } from "./contour";
import { effectivePaint, fillRule, overshootSides, paintBlend, type EffectivePaint } from "./paint";
import { MORPH_MOTION_WRAPPER_STYLE } from "./motion";
import { morphRestPose, recipeAsMorph } from "./recipe";
import { APERTURE_REACH, APERTURE_REACH_ID_SUFFIX, spreadStroke } from "./render";
import {
  ancestry,
  cloneElement,
  compositingValue,
  styleDeclarations,
  convertToPath,
  drawnLeaves,
  effectiveLabel,
  extractTree,
  isAncestorOrSelf,
  isShape,
  localGeometry,
  namespaceTree,
  partClosure,
  readArtDocument,
  serialize,
  setStyleProperty,
  styleDeclaration,
  subtree,
  unreadableGeometry,
  unreadableStyle,
  type ArtDocument,
  type Element,
} from "./svgDocument";
import {
  MORPH_BAKE_FORMAT,
  type MorphArtifact,
  type MorphBakeDiagnostic,
  type MorphDiagnosticCode,
  type MorphBlend,
  type MorphClipFrames,
  type MorphClipTarget,
  type MorphColor,
  type MorphFallback,
  type MorphFrames,
  type MorphGeometryRef,
  type MorphGradient,
  type MorphGradientBlend,
  type MorphMethodName,
  type MorphPaintBase,
  type MorphPaintPose,
  type MorphPart,
  type MorphRecipe,
  type MorphSegment,
  type MorphSpreadFill,
  type MorphSpreadNode,
  type MorphTransition,
} from "./types";

export const MORPH_BAKE_SAMPLES = 8;
export const MIXED_GROUP_COMBINATIONS = 4096;
const PRECISION = 1000;
const round = (n: number) => Math.round(n * PRECISION) / PRECISION || 0;

export interface MorphBakeInput {
  source: string;
  selection: AttributeSelection;
  recipes: MorphRecipe[];
  key: string;
  variant?: string;
  uri?: string;
}

export type MorphGeometryEntry = MorphResult | MorphFrames | { samples: number[][][]; edges: number[][][][]; loopKeys: string[][] };

export interface MorphGeometryCache {
  get(key: string): MorphGeometryEntry | undefined;
  set(key: string, value: MorphGeometryEntry): void;
}

export interface MorphBakeOptions {
  geometry?: MorphGeometryCache;
}

type Rest = typeof REST;
const REST = Symbol("rest");

interface Wrapper {
  clip: number;
  id: string;
  matrix: Affine;
  space: Affine;
}

const exactAffine = (m: Affine) => `matrix(${m.join(" ")})`;

interface Leaf {
  element: Element;
  node: string;
  key: string;
  label: string;
  group?: string;
  live: boolean;
}

function staticArtifact(
  input: MorphBakeInput,
  text: string,
  diagnostics: MorphBakeDiagnostic[],
  selection: AttributeSelection = input.selection,
): MorphArtifact {
  let rest = text;
  try {
    rest = filterSVGAttributes(text, selection);
  } catch {
  }
  return {
    format: MORPH_BAKE_FORMAT,
    key: input.key,
    morphs: input.recipes.map((recipe) => recipe.name),
    groups: {},
    ...(input.variant === undefined ? {} : { variant: input.variant }),
    status: "static",
    rest,
    idPrefix: idPrefixFor(input.key),
    parts: [],
    visibility: {},
    schedules: {},
    segments: [],
    frames: [],
    apertures: [],
    apertureEdges: [],
    clipTargets: [],
    diagnostics,
  };
}

export const idPrefixFor = (key: string) => `_m${hashText(key).slice(0, 8)}_`;

const drivers = (morphs: readonly string[]) => (morphs.length > 1 ? "the morphs drive" : "the morph drives");

function composites(element: Element): boolean {
  for (const [name, value] of Object.entries(element.attributes)) {
    if (typeof value === "string" && compositingValue(name.toLowerCase(), value)) return true;
  }
  return styleDeclarations(element).some(([name, , clean]) => compositingValue(name, clean));
}

const packed = (subpaths: Subpath[]): number[] => {
  const out: number[] = [];
  for (const s of subpaths) {
    for (const c of s.segments) out.push(c.p0[0], c.p0[1], c.c1[0], c.c1[1], c.c2[0], c.c2[1], c.p1[0], c.p1[1]);
  }
  return out;
};

const pathData = (subpaths: Subpath[]): string =>
  subpaths
    .map((s) => {
      if (!s.segments.length) return "";
      let d = `M${round(s.segments[0]!.p0[0])},${round(s.segments[0]!.p0[1])}`;
      for (const c of s.segments) {
        d += `C${round(c.c1[0])},${round(c.c1[1])} ${round(c.c2[0])},${round(c.c2[1])} ${round(c.p1[0])},${round(c.p1[1])}`;
      }
      return s.closed ? `${d}Z` : d;
    })
    .join("");

const closedPathData = (subpaths: Subpath[]): string => pathData(subpaths.map((s) => ({ ...s, closed: true })));

type Cubic = Subpath["segments"][number];

function frameSubpaths(frames: MorphFrames, values: number[]): Subpath[] {
  const out: Subpath[] = [];
  let k = 0;
  frames.segmentCounts.forEach((count, si) => {
    const segments: Cubic[] = [];
    for (let i = 0; i < count; i++) {
      if (frames.lines) {
        const j = (i + 1) % count;
        const p0: Point = [values[k + 2 * i]!, values[k + 2 * i + 1]!];
        const p1: Point = [values[k + 2 * j]!, values[k + 2 * j + 1]!];
        segments.push({ p0, c1: p0, c2: p1, p1 });
      } else {
        const o = k + 8 * i;
        segments.push({ p0: [values[o]!, values[o + 1]!], c1: [values[o + 2]!, values[o + 3]!], c2: [values[o + 4]!, values[o + 5]!], p1: [values[o + 6]!, values[o + 7]!] });
      }
    }
    k += (frames.lines ? 2 : 8) * count;
    out.push({ segments, closed: frames.closed[si] ?? true });
  });
  return out;
}

function loopArea(flat: number[]): number {
  let twice = 0;
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const j = (i + 2) % flat.length;
    twice += flat[i]! * flat[j + 1]! - flat[j]! * flat[i + 1]!;
  }
  return Math.abs(twice) / 2;
}

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function hullBox(subpaths: readonly Subpath[]): Box | null {
  const points = subpaths.flatMap((subpath) => subpath.segments.flatMap((cubic) => [cubic.p0, cubic.c1, cubic.c2, cubic.p1]));
  if (!points.length) return null;
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

const boxesMeet = (a: Box, b: Box) => a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;

function conditionOf(m: Affine): number {
  const [a, b, c, d] = m;
  const sum = a * a + b * b + c * c + d * d;
  const det = Math.abs(a * d - b * c);
  const root = Math.sqrt(Math.max(0, sum * sum - 4 * det * det));
  const least = Math.sqrt(Math.max(0, (sum - root) / 2));
  return least > 0 ? Math.sqrt((sum + root) / 2) / least : Infinity;
}

const CLOSED_FRACTION = 0.01;

const ROOTED_ERROR_FRACTION = 1e-4;

const loopsPathData = (loops: number[][]): string =>
  loops
    .map((flat) => {
      if (flat.length < 2) return "";
      let d = `M${flat[0]},${flat[1]}`;
      for (let i = 2; i + 1 < flat.length; i += 2) d += `L${flat[i]},${flat[i + 1]}`;
      return `${d}Z`;
    })
    .join("");

const cubicExtremes = (c: Subpath["segments"][number]): Point[] => {
  const at = (t: number): Point => {
    const u = 1 - t;
    const [a, b, d, e] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    return [
      a * c.p0[0] + b * c.c1[0] + d * c.c2[0] + e * c.p1[0],
      a * c.p0[1] + b * c.c1[1] + d * c.c2[1] + e * c.p1[1],
    ];
  };
  const points: Point[] = [c.p0, c.p1];
  for (const axis of [0, 1] as const) {
    const [p, q, r, s] = [c.p0[axis], c.c1[axis], c.c2[axis], c.p1[axis]];
    const qa = -p + 3 * q - 3 * r + s;
    const qb = 2 * (p - 2 * q + r);
    const qc = q - p;
    const roots =
      Math.abs(qa) < 1e-12
        ? Math.abs(qb) < 1e-12
          ? []
          : [-qc / qb]
        : (() => {
            const disc = qb * qb - 4 * qa * qc;
            if (disc < 0) return [];
            const root = Math.sqrt(disc);
            return [(-qb + root) / (2 * qa), (-qb - root) / (2 * qa)];
          })();
    for (const t of roots) if (t > 0 && t < 1) points.push(at(t));
  }
  return points;
};

const isLine = (c: Subpath["segments"][number]) =>
  c.c1[0] === c.p0[0] && c.c1[1] === c.p0[1] && c.c2[0] === c.p1[0] && c.c2[1] === c.p1[1];

function framesFor(morph: SubpathMorph, space: Affine): MorphFrames {
  const count = MORPH_BAKE_SAMPLES;
  const sampled: Subpath[][] = [];
  for (let i = 0; i < count; i++) sampled.push(applySubpaths(space, morph.frame(i / (count - 1))));
  const first = sampled[0]!;
  const lines = sampled.every((frame) => frame.every((s) => s.closed && s.segments.every(isLine)));
  const frames = sampled.map((frame) =>
    lines
      ? frame.flatMap((s) => s.segments.flatMap((c) => [round(c.p0[0]), round(c.p0[1])]))
      : packed(frame).map(round),
  );
  return {
    count,
    segmentCounts: first.map((s) => s.segments.length),
    closed: first.map((s) => s.closed),
    ...(lines ? { lines: true } : {}),
    frames,
  };
}

const reversedBend = (track: BendTrack): BendTrack => ({
  ...track,
  from: track.to,
  to: track.from,
  canonicalFrom: track.canonicalTo,
  canonicalTo: track.canonicalFrom,
  frame: (p) => track.frame(1 - p),
  canonical: (p) => track.canonical(1 - p),
  tips: (p) => track.tips(1 - p),
  edges: (p, n) => track.edges(1 - p, n),
});

export function resampleLoop(loop: Point[], count: number): Point[] {
  if (loop.length === count || loop.length === 0) return loop;
  const lengths: number[] = [0];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i]!;
    const b = loop[(i + 1) % loop.length]!;
    lengths.push(lengths[i]! + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = lengths[loop.length]!;
  const out: Point[] = [];
  let edge = 0;
  for (let k = 0; k < count; k++) {
    const at = (total * k) / count;
    while (edge < loop.length - 1 && lengths[edge + 1]! < at) edge++;
    const a = loop[edge]!;
    const b = loop[(edge + 1) % loop.length]!;
    const span = lengths[edge + 1]! - lengths[edge]!;
    const f = span > 0 ? (at - lengths[edge]!) / span : 0;
    out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
  }
  return out;
}

const isBend = (track: unknown): track is BendTrack =>
  !!track && typeof (track as BendTrack).tips === "function" && typeof (track as BendTrack).edges === "function";

export function* bakeSteps(
  input: MorphBakeInput,
  options: MorphBakeOptions = {},
): Generator<void, MorphArtifact, void> {
  const { recipes, selection } = input;
  const morphNames = recipes.map((recipe) => recipe.name);
  const diagnostics: MorphBakeDiagnostic[] = [];
  const report = (
    code: MorphDiagnosticCode,
    severity: "warning" | "error",
    message: string,
    where: { layer?: string; path?: string; morphs?: string[] } = {},
  ) => {
    const morphs = where.morphs ?? morphNames;
    if (diagnostics.some((d) => d.code === code && d.message === message && d.path === where.path && d.morphs.join("\n") === morphs.join("\n"))) return;
    diagnostics.push({
      code,
      severity,
      message,
      morphs,
      ...(input.uri === undefined ? {} : { uri: input.uri }),
      ...(input.variant === undefined ? {} : { variant: input.variant }),
      ...(where.layer === undefined ? {} : { layer: where.layer }),
      ...(where.path === undefined ? {} : { path: where.path }),
    });
  };
  let text: string;
  let doc: ArtDocument | undefined;
  try {
    text = normalizeSVGAttributeNames(decodeSVGSource(input.source));
    doc = readArtDocument(text);
  } catch {
    text = input.source;
    doc = undefined;
  }
  if (!doc) {
    report("source-unreadable", "error", "The artwork could not be read as SVG, so it shows without the morph.");
    return staticArtifact(input, text, diagnostics);
  }
  const vocabulary = doc.vocabulary;
  const restPose: Record<string, string> = table();
  for (const recipe of recipes) Object.assign(restPose, morphRestPose(recipe));
  const restOf = new Map(Object.entries(restPose));
  const shown = poseSelection(vocabulary, selection, restPose);
  const disable = () => staticArtifact(input, text, diagnostics, shown);

  if (doc.styleSheet) {
    report(
      "unsupported-element",
      "error",
      `This artwork carries a style sheet (\`${doc.styleSheet}\`), whose rules the bake does not read, so this variant shows without the morph. Inline \`style\` attributes and presentation attributes are read.`,
    );
    return disable();
  }
  for (const element of subtree(doc.root)) {
    const unreadable = unreadableStyle(element);
    if (unreadable === undefined) continue;
    const id = element.attributes["id"];
    const key = doc.info.get(element)?.key;
    const label = effectiveLabel(doc, element);
    report(
      "unsupported-element",
      "error",
      `\`<${element.tagName}${id === undefined ? "" : ` id="${id}"`}>\`${label ? ` in layer "${label}"` : ""} has a style the bake cannot read safely (\`${unreadable}\`), so this variant shows without the morph. The bake reads inline styles in plain ASCII, without \`all\`, \`var()\`, comments, escapes, character references or strings, and opacity as a number or a percentage.`,
      { ...(label ? { layer: label } : {}), ...(key === undefined ? {} : { path: key }) },
    );
    return disable();
  }
  for (const element of subtree(doc.root)) {
    const transform = element.attributes["transform"];
    if (transform === undefined || parseTransform(transform)) continue;
    const id = element.attributes["id"];
    const key = doc.info.get(element)?.key;
    const label = effectiveLabel(doc, element);
    report(
      "unsupported-transform",
      "error",
      `\`<${element.tagName}${id === undefined ? "" : ` id="${id}"`}>\`${label ? ` in layer "${label}"` : ""} has a \`transform\` attribute the bake cannot read safely (\`${transform}\`), so this variant shows without the morph. The bake reads the six transform functions with plain numbers, separated by space, tab, line breaks or a comma.`,
      { ...(label ? { layer: label } : {}), ...(key === undefined ? {} : { path: key }) },
    );
    return disable();
  }

  const recipeOfGroup = new Map<string, MorphRecipe>();
  for (const recipe of recipes) {
    const required = morphRequirements(recipeAsMorph(recipe));
    const binding = bindVariant(vocabulary, input.variant ?? "", selection, required);
    if (binding.status !== "active") {
      const why = binding.problems.map((p) => p.message).join("; ");
      report(
        "inactive-variant",
        "warning",
        `\`${recipe.name}\` does not play on this variant${why ? `: ${why}` : ""}.`,
        { morphs: [recipe.name] },
      );
      return disable();
    }
    for (const group of required.groups.keys()) recipeOfGroup.set(group, recipe);
  }
  const ofGroup = (group: string) => ({ morphs: [recipeOfGroup.get(group)!.name] });
  const ofGroups = (groups: Iterable<string>) => ({ morphs: morphNames.filter((name) => [...groups].some((group) => recipeOfGroup.get(group)?.name === name)) });
  const ofLeaf = (leaf: Leaf) => (leaf.group === undefined ? {} : ofGroup(leaf.group));
  const recipeFor = (leaf: Leaf): MorphRecipe => recipeOfGroup.get(leaf.group!)!;

  const restName = (group: string): string => restOf.get(group) ?? "rest";
  const schedules = new Map<string, { offset: number; state: string | Rest }[]>();
  for (const group of recipeOfGroup.keys()) {
    const rest = restOf.get(group);
    const entries: { offset: number; state: string | Rest }[] = [];
    for (const keyframe of recipeOfGroup.get(group)!.keyframes) {
      const state = own(keyframe.states, group);
      if (state === undefined) continue;
      entries.push({ offset: keyframe.offset, state: state === rest ? REST : state });
    }
    if (!entries.length) continue;
    if (entries[0]!.offset > 0) entries.unshift({ offset: 0, state: REST });
    if (entries[entries.length - 1]!.offset < 1) entries.push({ offset: 1, state: REST });
    schedules.set(group, entries);
  }

  const selectionFor = (group: string, state: string | Rest): AttributeSelection =>
    state === REST ? shown : poseSelection(vocabulary, selection, { ...restPose, [group]: state });
  const stateKey = (state: string | Rest) => (state === REST ? "" : state);
  const poseKey = (group: string, state: string) => (state === restOf.get(group) ? "" : state);
  const restVisible = evaluateAttributeVisibility(vocabulary, shown).visible;
  const visibleIn = new Map<string, Map<string, Record<string, boolean>>>();
  for (const [group, entries] of schedules) {
    const byState = new Map<string, Record<string, boolean>>([["", restVisible]]);
    for (const { state } of entries) {
      if (!byState.has(stateKey(state))) {
        byState.set(stateKey(state), evaluateAttributeVisibility(vocabulary, selectionFor(group, state)).visible);
      }
    }
    visibleIn.set(group, byState);
  }

  const groupOf = new Map<string, string>();
  for (const layer of vocabulary.layers) {
    for (const [group, byState] of visibleIn) {
      const values = new Set([...byState.values()].map((v) => !!v[layer.key]));
      if (values.size < 2) continue;
      const other = groupOf.get(layer.key);
      if (other && other !== group) {
        const where = ofGroups([other, group]);
        report(
          "mixed-groups",
          "error",
          `Layer "${layer.name}" changes with both \`${other}\` and \`${group}\`; a drawing can belong to only one group ${drivers(where.morphs)}.`,
          { layer: layer.name, path: layer.key, ...where },
        );
        return disable();
      }
      groupOf.set(layer.key, group);
    }
  }
  const layerByKey = new Map(vocabulary.layers.map((layer) => [layer.key, layer]));
  const drivenNames = (layer: (typeof vocabulary.layers)[number]): string[] => {
    const names = new Set<string>();
    const seen = new Set<string>();
    for (let at: typeof layer | undefined = layer; at && !seen.has(at.key); at = at.parent === undefined ? undefined : layerByKey.get(at.parent)) {
      seen.add(at.key);
      for (const condition of at.parsed.conditions) if (visibleIn.has(condition.group)) names.add(condition.group);
    }
    return [...names].sort();
  };
  const combined = new Map<string, Record<string, boolean>>();
  for (const layer of vocabulary.layers) {
    const names = drivenNames(layer);
    if (names.length < 2) continue;
    const choices = names.map((group) => [...visibleIn.get(group)!.keys()]);
    const count = choices.reduce((product, list) => product * list.length, 1);
    const owner = groupOf.get(layer.key);
    const mixed = (message: string) => {
      const where = ofGroups(names);
      report("mixed-groups", "error", `Layer "${layer.name}" ${message} A drawing can belong to only one group ${drivers(where.morphs)}.`, { layer: layer.name, path: layer.key, ...where });
      return disable();
    };
    if (count > MIXED_GROUP_COMBINATIONS) {
      return mixed(`is conditioned on ${names.map((g) => `\`${g}\``).join(", ")}, whose ${count} combinations of states are more than the bake checks.`);
    }
    for (let index = 0; index < count; index++) {
      const pose: Record<string, string> = {};
      let rest = index;
      names.forEach((group, i) => {
        const list = choices[i]!;
        const state = list[rest % list.length]!;
        rest = Math.floor(rest / list.length);
        if (state) pose[group] = state;
      });
      if (Object.keys(pose).length < 2) continue;
      const key = JSON.stringify(pose);
      let together = combined.get(key);
      if (!together) combined.set(key, (together = evaluateAttributeVisibility(vocabulary, poseSelection(vocabulary, selection, { ...restPose, ...pose })).visible));
      const alone = owner === undefined ? restVisible : visibleIn.get(owner)!.get(pose[owner] ?? "")!;
      if (!!together[layer.key] === !!alone[layer.key]) continue;
      const meet = Object.entries(pose).map(([group, state]) => `\`${group}.${state}\``).join(" and ");
      return mixed(`depends on ${names.map((g) => `\`${g}\``).join(" and ")} together: it ${together[layer.key] ? "shows" : "hides"} when ${meet} meet, which no one group does alone.`);
    }
  }
  const keyOf = (element: Element): string | undefined => {
    for (const entry of ancestry(doc!, element)) if (entry.key !== undefined) return entry.key;
    return undefined;
  };
  const visibleAt = (element: Element, visible: Record<string, boolean>) => {
    const key = keyOf(element);
    return key === undefined ? true : !!visible[key];
  };
  const unionVisible = (element: Element) =>
    visibleAt(element, restVisible) ||
    [...visibleIn.values()].some((byState) => [...byState.values()].some((v) => visibleAt(element, v)));

  const allLeaves = drawnLeaves(doc).filter(unionVisible);
  const drawsLabel = (label: string) =>
    [...doc!.byKey.values()].some(
      (e) => e.layer?.parsed.label === label && !e.resource && allLeaves.some((leaf) => isAncestorOrSelf(doc!, e.element, leaf)),
    );
  const clips = recipes.flatMap((recipe) =>
    recipe.clips
      .map((clip, index) => ({ ...clip, number: index + 1, morphs: [recipe.name] }))
      .filter((clip) => clip.targets.some(drawsLabel)),
  );
  const targetsByClip: Element[][] = clips.map((clip) => {
    const found: Element[] = [];
    for (const label of clip.targets) {
      const matches = [...doc!.byKey.values()].filter((e) => e.layer?.parsed.label === label && !e.resource);
      if (!matches.length) {
        report("target-missing", "warning", `Clip ${clip.number} targets \`${label}\`, but this artwork has no layer with that label.`, { layer: label, morphs: clip.morphs });
      }
      for (const match of matches) found.push(match.element);
    }
    return found.filter((e) => !found.some((other) => other !== e && isAncestorOrSelf(doc!, other, e)));
  });

  const inTarget = (element: Element) =>
    targetsByClip.some((targets) => targets.some((t) => isAncestorOrSelf(doc!, t, element)));
  const labelledAny = (element: Element, labels: readonly string[]) =>
    [...ancestry(doc!, element)].some((entry) => {
      const label = entry.layer?.parsed.label;
      return !!label && labels.includes(label);
    });
  const needs = (element: Element, group: string, state: string) =>
    [...ancestry(doc!, element)].some((entry) =>
      entry.layer?.parsed.conditions.some(
        (c) => c.group === group && c.options.length > 0 && c.options.every((o) => o === state),
      ),
    );
  const restDrawn = allLeaves.filter((element) => visibleAt(element, restVisible));
  const appliedPaints = recipes.flatMap((recipe) =>
    (recipe.paints ?? []).flatMap((entry, index) => {
      const pose = parseMorphQualifiedState(entry.state);
      const visible = pose ? visibleIn.get(pose.group)?.get(poseKey(pose.group, pose.state)) : undefined;
      if (!pose || !visible) return [];
      if (entry.when !== undefined) {
        const when = parseMorphQualifiedState(entry.when);
        if (!when || !restDrawn.some((element) => needs(element, when.group, when.state))) return [];
      }
      return [{ entry, index, pose, visible, morphs: [recipe.name] }];
    }),
  );
  const edgeLabelList = clips.flatMap((clip) => clip.between);
  const motionOf = new Map<Element, string>();
  for (const { label, morphs } of recipes.flatMap((recipe) => (recipe.motion ?? []).map((label) => ({ label, morphs: [recipe.name] })))) {
    const matches = [...doc.byKey.values()].filter((e) => e.layer?.parsed.label === label && !e.resource).map((e) => e.element);
    for (const element of matches) {
      if (matches.some((other) => other !== element && isAncestorOrSelf(doc!, other, element))) continue;
      const drawn = allLeaves.filter((leaf) => isAncestorOrSelf(doc!, element, leaf));
      if (!drawn.length) continue;
      if (drawn.some((leaf) => inTarget(leaf) || labelledAny(leaf, edgeLabelList))) {
        report(
          "motion-ignored",
          "warning",
          `A keyframe moves "${label}", which draws part of a clip's edges or targets. Apertures are cut where the artwork draws their edges and do not follow layer motion, so "${label}" holds still.`,
          { layer: label, morphs },
        );
        continue;
      }
      const inside = new Set(subtree(element));
      const outside = allLeaves.filter((leaf) => !inside.has(leaf));
      const copied = [...partClosure(doc, outside)].find((id) => {
        const target = doc!.byId.get(id)!;
        return inside.has(target) && drawnLeaves(doc!, target).length > 0;
      });
      if (copied !== undefined) {
        report(
          "motion-ignored",
          "warning",
          `A keyframe moves "${label}", but "${copied}" inside it is drawn again by reference from outside it, and that copy cannot follow the layer's motion, so "${label}" holds still.`,
          { layer: label, morphs },
        );
        continue;
      }
      motionOf.set(element, label);
    }
  }
  const inMotion = (element: Element) => [...motionOf.keys()].some((target) => isAncestorOrSelf(doc!, target, element));
  const live = new Set<Element>();
  for (const element of allLeaves) {
    const key = keyOf(element);
    if ((key !== undefined && groupOf.has(key)) || inTarget(element) || inMotion(element)) live.add(element);
    else if (appliedPaints.some(({ entry, visible }) => visibleAt(element, visible) && labelledAny(element, entry.targets))) live.add(element);
  }
  const moving = new Set(live);
  let grew = true;
  while (grew) {
    grew = false;
    for (const element of [...live]) {
      for (const entry of ancestry(doc, element)) {
        if (entry.element === element || !composites(entry.element)) continue;
        for (const leaf of drawnLeaves(doc, entry.element)) {
          if (unionVisible(leaf) && !live.has(leaf)) {
            live.add(leaf);
            grew = true;
          }
        }
      }
    }
  }
  const leaves: Leaf[] = [];
  const leafOf = new Map<Element, Leaf>();
  let nodeCount = 0;
  for (const element of allLeaves) {
    const key = keyOf(element) ?? "";
    const leaf: Leaf = {
      element,
      node: live.has(element) ? `n${nodeCount++}` : "",
      key,
      label: effectiveLabel(doc, element),
      live: live.has(element),
      ...(groupOf.has(key) ? { group: groupOf.get(key)! } : {}),
    };
    leaves.push(leaf);
    leafOf.set(element, leaf);
  }
  const nodeOf = (leaf: Leaf) => leaf.node;
  const isPath = (leaf: Leaf) => leaf.element.tagName.toLowerCase() === "path";
  const carriers = new Map<Leaf, string[]>();
  const carrierOf = (leaf: Leaf, index: number): string => {
    const list = carriers.get(leaf) ?? [];
    while (list.length <= index) list.push(`n${nodeCount++}`);
    carriers.set(leaf, list);
    return list[index]!;
  };

  const policy = <F extends "blend" | "method" | "fallback">(leaf: Leaf, field: F): MorphRecipe[F] => {
    const recipe = recipeFor(leaf);
    for (const entry of ancestry(doc!, leaf.element)) {
      const label = entry.layer?.parsed.label;
      const value = label ? own(recipe.layers, label)?.[field] : undefined;
      if (value) return value as MorphRecipe[F];
    }
    return recipe[field];
  };
  const depthOf = (leaf: Leaf): { depth: string; label?: string } => {
    const recipe = recipeFor(leaf);
    for (const entry of ancestry(doc!, leaf.element)) {
      const label = entry.layer?.parsed.label;
      const depth = label ? own(recipe.layers, label)?.depth : undefined;
      if (depth) return { depth, label };
    }
    return { depth: recipe.depth ?? MORPH_DEPTH_REST };
  };
  const spreadOf = (leaf: Leaf): { spread: number; label?: string } => {
    const recipe = recipeFor(leaf);
    for (const entry of ancestry(doc!, leaf.element)) {
      const label = entry.layer?.parsed.label;
      const spread = label ? own(recipe.layers, label)?.spread : undefined;
      if (spread !== undefined) return { spread, label };
    }
    return { spread: recipe.spread ?? 0 };
  };
  const depthPose = (depth: string, group: string): Record<string, boolean> | undefined => {
    const pose = parseMorphDepth(depth);
    if (!pose || pose === MORPH_DEPTH_REST) return restVisible;
    if (pose.group !== group) return undefined;
    if (pose.state === restOf.get(group)) return restVisible;
    return visibleIn.get(group)?.get(pose.state);
  };
  const centre = (leaf: Leaf): Point | undefined => {
    const geometry = rootGeometry(leaf);
    return geometry ? boxCentre(geometry) : undefined;
  };
  const boxCentre = (geometry: Subpath[]): Point | undefined => {
    let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const subpath of geometry) {
      for (const cubic of subpath.segments) {
        for (const [x, y] of cubicExtremes(cubic)) {
          minX = Math.min(minX, x);
          minY = Math.min(minY, y);
          maxX = Math.max(maxX, x);
          maxY = Math.max(maxY, y);
        }
      }
    }
    return minX <= maxX ? [(minX + maxX) / 2, (minY + maxY) / 2] : undefined;
  };
  const drawingIn = (pose: Record<string, boolean>, leaf: Leaf, group: string): Leaf | undefined =>
    nearestDrawing(pose, leaf.label, group, centre(leaf));
  const nearestDrawing = (pose: Record<string, boolean>, label: string, group: string, origin: Point | undefined): Leaf | undefined => {
    let best: { leaf: Leaf; distance: number } | undefined;
    for (const candidate of leaves) {
      if (!candidate.live || candidate.group !== group || candidate.label !== label) continue;
      if (!visibleAt(candidate.element, pose)) continue;
      const at = centre(candidate);
      if (!at) continue;
      const distance = origin ? Math.hypot(at[0] - origin[0], at[1] - origin[1]) : 0;
      if (!best || distance < best.distance) best = { leaf: candidate, distance };
    }
    return best?.leaf;
  };
  const edgeLabels = new Set(edgeLabelList);
  const partnersOf = (leaf: Leaf): string[] | undefined => {
    const list = leaf.label ? own(recipeFor(leaf).layers, leaf.label)?.partner : undefined;
    return list?.length && !edgeLabels.has(leaf.label) && rootGeometry(leaf) && elementSpace(leaf) ? list : undefined;
  };
  const partnerChoice = (
    leaf: Leaf,
    list: readonly string[],
    pose: Record<string, boolean>,
    group: string,
    origin: Point | undefined,
    carriedThere: Iterable<Leaf> = [],
  ): "name" | Leaf | undefined => {
    for (const label of list) {
      if (label !== leaf.label) {
        const found = nearestDrawing(pose, label, group, origin);
        if (found) return found;
      } else if (
        [...carriedThere].some((c) => c !== leaf && c.label === label) ||
        leaves.some((c) => c !== leaf && c.live && c.group === group && c.label === label && visibleAt(c.element, pose))
      ) {
        return "name";
      }
    }
    return undefined;
  };
  const shapeIn = (leaf: Leaf, partner: Leaf): string => pathData(applySubpaths(elementSpace(leaf)!, rootGeometry(partner)!));
  const reportMissingPartner = (leaf: Leaf, list: readonly string[]) =>
    report(
      "partner-missing",
      "warning",
      `"${leaf.label}" takes the drawing of ${list.map((l) => `"${l}"`).join(", ")} where a pose draws none of its own, but a pose it moves to or from draws none of them either, so there it ${inTarget(leaf.element) ? "holds while the aperture moves" : "uses its fallback"}.`,
      { layer: leaf.label, ...ofLeaf(leaf) },
    );
  const paintPosesOf = (): MorphPaintPose[] => {
    const out: MorphPaintPose[] = [];
    const leafByNode = new Map(leaves.filter((l) => l.live).map((l) => [l.node, l]));
    for (const { entry, index, pose, visible, morphs } of appliedPaints) {
      const drawn = leaves.filter(
        (l) => l.live && (l.group === pose.group || l.group === undefined) && visibleAt(l.element, visible) && labelledAny(l.element, entry.targets),
      );
      const carried = new Map<string, Leaf>();
      for (const segment of segments) {
        if (segment.group !== pose.group) continue;
        const sides = [segment.to.state === pose.state ? segment.carry?.to : undefined, segment.from.state === pose.state ? segment.carry?.from : undefined];
        for (const side of sides) {
          for (const [node, leaf] of (side && carriedSources.get(side)) ?? []) {
            if (labelledAny(leaf.element, entry.targets)) carried.set(node, leaf);
          }
        }
      }
      for (const label of entry.targets) {
        if (drawn.some((l) => labelledAny(l.element, [label])) || [...carried.values()].some((l) => labelledAny(l.element, [label]))) continue;
        report(
          "paint-target-missing",
          "warning",
          `\`paints\` entry ${index + 1} paints "${label}" at \`${entry.state}\`, but that pose draws no "${label}", so nothing of it takes the entry's paint.`,
          { layer: label, morphs },
        );
      }
      if (!drawn.length && !carried.size) continue;
      const colors: ["fill" | "stroke", MorphColor][] = [];
      for (const name of ["fill", "stroke"] as const) {
        const color = entry[name] === undefined ? undefined : readEntryColor(entry[name]);
        if (color) colors.push([name, color]);
      }
      const ownColor = (paint: EffectivePaint, name: "fill" | "stroke", color: MorphColor): MorphColor | undefined => {
        const value = paint[name];
        return value === "none" ? [color[0], color[1], color[2], 0] : value;
      };
      const nodes: Record<string, MorphPaintBase> = table();
      for (const leaf of drawn) {
        const base: MorphPaintBase = {};
        for (const [name, color] of colors) {
          const value = ownColor(paintOf(leaf), name, color);
          if (value) base[name] = value;
        }
        const opacity = paintOf(leaf).opacity;
        if (entry.opacity !== undefined && opacity !== undefined) base.opacity = opacity;
        nodes[leaf.node] = base;
      }
      for (const [node, leaf] of carried) {
        const base: MorphPaintBase = {};
        for (const [name, color] of colors) {
          const value = ownColor(paintOf(leaf), name, color);
          if (value) base[name] = value;
        }
        const opacity = paintOf(leaf).opacity;
        if (entry.opacity !== undefined && opacity !== undefined) base.opacity = opacity;
        nodes[node] = base;
      }
      const tracks: MorphPaintPose["tracks"] = [];
      segments.forEach((segment, s) => {
        if (segment.group !== pose.group) return;
        const arriving = segment.to.state === pose.state;
        const leaving = segment.from.state === pose.state;
        for (const t of segment.transitions) {
          if (t.kind !== "morph") continue;
          const carriedHere = (side: Record<string, string> | undefined) => {
            const leaf = side && carriedSources.get(side)?.get(t.draw);
            return leaf && labelledAny(leaf.element, entry.targets) ? leaf : undefined;
          };
          const source = t.partner ? (arriving ? carriedHere(segment.carry?.to) : undefined) ?? (leaving ? carriedHere(segment.carry?.from) : undefined) : undefined;
          if (t.partner ? !source : !((arriving && t.to in nodes) || (leaving && t.from in nodes))) continue;
          const ends: MorphPaintPose["tracks"][number]["ends"] = {};
          for (const [name, color] of colors) {
            const recorded = t.paint?.[name];
            const a = recorded?.[0] ?? ownColor(paintOf(source ?? leafByNode.get(t.from)!), name, color);
            const b = recorded?.[1] ?? ownColor(paintOf(source ?? leafByNode.get(t.to)!), name, color);
            if (a && b) ends[name] = [a, b];
          }
          if (entry.opacity !== undefined) {
            const a = t.paint?.opacity?.[0] ?? paintOf(source ?? leafByNode.get(t.from)!).opacity;
            const b = t.paint?.opacity?.[1] ?? paintOf(source ?? leafByNode.get(t.to)!).opacity;
            if (a !== undefined && b !== undefined) ends.opacity = [a, b];
          }
          tracks.push({ segment: s, draw: t.draw, ends });
        }
      });
      out.push({
        group: pose.group,
        state: pose.state,
        span: entry.span,
        ...Object.fromEntries(colors),
        ...(entry.opacity === undefined ? {} : { opacity: entry.opacity }),
        nodes,
        tracks,
      });
    }
    return out;
  };
  const depthUse = new Map<string, { label: string; depth: string; groups: Set<string>; used: boolean; morphs: string[] }>();

  const geometryOf = new Map<Leaf, Subpath[] | null>();
  const rootGeometry = (leaf: Leaf): Subpath[] | null => {
    if (geometryOf.has(leaf)) return geometryOf.get(leaf)!;
    let value: Subpath[] | null = null;
    const unreadable = isShape(leaf.element) ? unreadableGeometry(leaf.element) : undefined;
    if (unreadable) {
      report("unsupported-element", "warning", `Layer "${leaf.label || leaf.key}" sets its geometry with ${unreadable}, which this bake cannot read exactly, so it fades instead of moving.`, { layer: leaf.label, path: leaf.key, ...ofLeaf(leaf) });
    } else if (isShape(leaf.element)) {
      const local = localGeometry(leaf.element) ?? [];
      const space = doc!.info.get(leaf.element)?.rootFromElement ?? null;
      if (!space) {
        report("unsupported-transform", "warning", `Layer "${leaf.label || leaf.key}" has a transform this bake cannot follow, so it fades instead of moving.`, { layer: leaf.label, path: leaf.key, ...ofLeaf(leaf) });
      } else if (local.length) {
        value = applySubpaths(space, local);
      }
    }
    geometryOf.set(leaf, value);
    return value;
  };
  const paints = new Map<Leaf, EffectivePaint>();
  const paintOf = (leaf: Leaf): EffectivePaint => {
    let paint = paints.get(leaf);
    if (!paint) paints.set(leaf, (paint = effectivePaint(doc!, leaf.element)));
    return paint;
  };
  const elementSpace = (leaf: Leaf): Affine | null => {
    const m = doc!.info.get(leaf.element)?.rootFromElement;
    return m ? invert(m) : null;
  };
  const prefix = idPrefixFor(input.key);
  const gradientsRead = new Map<string, MorphGradient | undefined>();
  const gradientOf = (id: string): MorphGradient | undefined => {
    if (!gradientsRead.has(id)) gradientsRead.set(id, readGradient(doc!, id));
    return gradientsRead.get(id);
  };
  const gradientIn = (leaf: Leaf, name: "fill" | "stroke", space: Affine): MorphGradient | undefined => {
    const id = paintOf(leaf).server[name];
    const gradient = id === undefined ? undefined : gradientOf(id);
    const from = doc!.info.get(leaf.element)?.rootFromElement;
    if (!gradient || !from) return undefined;
    if (gradient.units === "objectBoundingBox") return gradient;
    const fine = (n: number) => Number(n.toPrecision(12)) || 0;
    const transform = multiply(multiply(space, from), gradient.transform as Affine).map(fine);
    return gradientNumbers(transform) ? { ...gradient, transform } : undefined;
  };
  const gradientCopies = new Map<string, { id: string; home: Leaf; gradient: MorphGradient }>();
  let gradientSerial = 0;
  const gradientBlends = (from: Leaf, to: Leaf, home: Leaf, draw: string, space: Affine) => {
    const out: { fill?: MorphGradientBlend; stroke?: MorphGradientBlend } = {};
    const matched = { fill: false, stroke: false };
    for (const name of ["fill", "stroke"] as const) {
      const a = gradientIn(from, name, space);
      const b = gradientIn(to, name, space);
      if (!a || !b || !gradientsMatch(a, b)) continue;
      matched[name] = true;
      const same = (x: MorphGradient | undefined) => JSON.stringify(x) === JSON.stringify(a);
      if (same(b) && same(gradientIn(home, name, space))) continue;
      const key = `${draw}:${name}:${a.kind}:${a.units}:${a.spread}:${a.stops.length}`;
      let copy = gradientCopies.get(key);
      if (!copy) {
        let id = `morph-gradient-${gradientSerial++}`;
        while (doc!.byId.has(id)) id = `morph-gradient-${gradientSerial++}`;
        copy = { id, home, gradient: a };
        gradientCopies.set(key, copy);
      }
      out[name] = { id: `${prefix}${copy.id}`, ends: [a, b] };
    }
    return { gradients: out, matched };
  };

  const growFillOf = (leaf: Leaf, write: boolean): MorphSpreadFill | undefined => {
    const paint = paintOf(leaf);
    const fillOpacity = paint["fill-opacity"];
    if (fillOpacity === undefined) return undefined;
    const id = paint.server.fill;
    if (id === undefined) {
      if (paint.fill === undefined) return undefined;
      return { fill: paint.fill === "none" ? [0, 0, 0, 0] : paint.fill, "fill-opacity": fillOpacity };
    }
    const space = elementSpace(leaf);
    const gradient = space ? gradientIn(leaf, "fill", space) : undefined;
    const alpha = gradient?.stops[0]?.[1][3];
    if (!gradient || alpha === undefined || gradient.stops.some(([, color]) => color[3] !== alpha)) return undefined;
    if (!write) return { gradient: "", alpha, "fill-opacity": fillOpacity };
    const key = `${leaf.node}:spread`;
    let copy = gradientCopies.get(key);
    if (!copy) {
      let copyId = `morph-gradient-${gradientSerial++}`;
      while (doc!.byId.has(copyId)) copyId = `morph-gradient-${gradientSerial++}`;
      copy = { id: copyId, home: leaf, gradient: { ...gradient, stops: gradient.stops.map(([offset, [r, g, b]]) => [offset, [r, g, b, 1]]) } };
      gradientCopies.set(key, copy);
    }
    return { gradient: `${prefix}${copy.id}`, alpha, "fill-opacity": fillOpacity };
  };
  const ownMask = (leaf: Leaf) => leaf.element.attributes["mask"] !== undefined || styleDeclaration(leaf.element, "mask") !== undefined;
  const spreadUse = new Map<string, { label: string; spread: number; morphs: string[]; used: boolean }>();
  for (const recipe of recipes) {
    for (const [label, layer] of Object.entries(recipe.layers)) {
      if (layer.spread) spreadUse.set(`${recipe.name}\n${label}`, { label, spread: layer.spread, morphs: [recipe.name], used: false });
    }
  }
  const spreadNodes = new Map<string, { grow: boolean; shrink?: number }>();
  const spreadOn = (node: string, spread: number | undefined) => {
    if (!spread) return;
    const entry = spreadNodes.get(node) ?? { grow: false };
    if (spread > 0) entry.grow = true;
    else entry.shrink ??= spread;
    spreadNodes.set(node, entry);
  };
  const takeSpread = (
    source: Leaf,
    ends: readonly Leaf[],
    markups: readonly Leaf[],
    shown: { shapes?: readonly Leaf[]; frames?: readonly { ref: MorphGeometryRef; leaf: Leaf }[] } = {},
  ): number | undefined => {
    const { spread, label } = spreadOf(source);
    if (!spread) return undefined;
    const use = label ? spreadUse.get(`${recipeFor(source).name}\n${label}`) : undefined;
    if (use) use.used = true;
    const ignored = (why: string) => {
      report(
        "spread-ignored",
        "warning",
        `"${source.label || source.key}" ${why}, so \`spread = "${spread}px"\` does not apply and it keeps its own size between poses.`,
        { ...(source.label ? { layer: source.label } : {}), ...ofLeaf(source) },
      );
      return undefined;
    };
    if (markups.some((leaf) => !rootGeometry(leaf))) {
      return ignored("has no outline the bake reads exactly (text, an image, a reference, or a shape whose geometry it cannot read)");
    }
    const strokedByPaints = (leaf: Leaf) => appliedPaints.some(({ entry }) => entry.stroke !== undefined && labelledAny(leaf.element, entry.targets));
    if (ends.some((leaf) => paintOf(leaf).stroke !== "none" || strokedByPaints(leaf))) {
      return ignored("paints a stroke, its own or a `paints` entry's, and `spread` grows or shrinks fills only");
    }
    if (spread > 0 && [...ends, ...markups].some((leaf) => !growFillOf(leaf, false))) {
      return ignored("has a fill that cannot be grown: a pattern, a gradient whose stops differ in opacity, or paint the bake cannot read");
    }
    if (spread > 0 && markups.some((leaf) => leaf.element.tagName.toLowerCase() === "polyline")) {
      return ignored("is a `polyline`, whose closing edge a stroke leaves out, so it cannot be grown evenly");
    }
    if (spread < 0 && markups.some(ownMask)) return ignored("has its own `mask`, and shrinking needs a mask of its own on the drawing");
    if (spread < 0) {
      const evenodd = (leaf: Leaf) => fillRule(doc!, leaf.element) === "evenodd";
      const outlines: { outline: Subpath[]; evenodd: boolean }[] = [
        ...[...ends, ...markups].map((leaf) => ({ outline: rootGeometry(leaf)!, evenodd: evenodd(leaf) })),
        ...(shown.shapes ?? []).map((shape) => ({ outline: rootGeometry(shape)!, evenodd: evenodd(source) })),
      ];
      for (const { ref, leaf } of shown.frames ?? []) {
        const sampled = frames[ref.index]!;
        for (const values of sampled.frames) outlines.push({ outline: frameSubpaths(sampled, values), evenodd: evenodd(leaf) });
      }
      const contours = outlines.map(({ outline, evenodd }) => ({ contours: outline.filter((subpath) => subpath.segments.length > 0), evenodd }));
      if (contours.some(({ contours }) => contours.length !== 1)) {
        return ignored("is more than one contour, and shrinking cuts along every contour's edge, even one with fill on both sides; draw each contour as a layer of its own to shrink it");
      }
      if (contours.some(({ contours: [contour], evenodd }) => contourOverlapsItself(contour!, evenodd))) {
        return ignored("has a contour that overlaps itself with fill on both sides, which shrinking would cut open");
      }
    }
    return spread;
  };

  const geometryCache: MorphGeometryCache = options.geometry ?? new Map();
  const frames: MorphFrames[] = [];
  const frameIndex = new Map<string, number>();
  const addFrames = (cacheKey: string, morph: SubpathMorph, space: Affine, reversed: boolean): MorphGeometryRef => {
    const forward = `${cacheKey}|${space.join(",")}`;
    const hit = frameIndex.get(forward);
    if (hit !== undefined) return { index: hit, reversed };
    let sampled = geometryCache.get(`frames:${forward}`) as MorphFrames | undefined;
    if (!sampled) {
      sampled = framesFor(morph, space);
      geometryCache.set(`frames:${forward}`, sampled);
    }
    frames.push(sampled);
    frameIndex.set(forward, frames.length - 1);
    return { index: frames.length - 1, reversed };
  };

  const morphFor = (from: Leaf, to: Leaf, method: MorphMethodName, who: Leaf = from): { morph: SubpathMorph | null; cacheKey: string; reversed: boolean } => {
    const forward = `${from.key}>${to.key}:${method}`;
    const backward = `${to.key}>${from.key}:${method}`;
    let found: { result: MorphResult; cacheKey: string; reversed: boolean } | undefined;
    for (const [key, reversed] of [[forward, false], [backward, true]] as const) {
      const cached = geometryCache.get(`pair:${key}`) as MorphResult | undefined;
      if (cached !== undefined) {
        found = { result: cached, cacheKey: key, reversed };
        break;
      }
    }
    if (!found) {
      const result = morphSubpaths(rootGeometry(from)!, rootGeometry(to)!, { method });
      geometryCache.set(`pair:${forward}`, result);
      found = { result, cacheKey: forward, reversed: false };
    }
    const { result, cacheKey, reversed } = found;
    if (!result.ok) {
      report(
        "method-failed",
        "warning",
        `\`${method}\` could not morph "${who.label}" (${result.failure.code}: ${result.failure.message}), so it uses its fallback.`,
        { layer: who.label, path: cacheKey.slice(0, cacheKey.indexOf(">")), ...ofLeaf(who) },
      );
      return { morph: null, cacheKey, reversed };
    }
    return { morph: result.morph, cacheKey, reversed };
  };

  const segments: MorphSegment[] = [];
  const carriedSources = new WeakMap<Record<string, string>, Map<string, Leaf>>();
  const apertures: number[][][][] = [];
  const apertureEdges: number[][][][][] = [];
  const apertureLoopKeys: string[][][] = [];
  const edgeHomes = new Map<MorphClipFrames, Map<string, Leaf>>();
  const apertureIndex = new Map<string, number>();
  const restLoops: (number[][] | undefined)[] = clips.map(() => undefined);
  const restLoopsAtRest = clips.map(() => false);
  const clipHasFrames = clips.map(() => false);

  for (const clip of clips) {
    if (!clip.between.some((label) => leaves.some((leaf) => leaf.label === label))) {
      report(
        "edge-missing",
        "error",
        `Clip ${clip.number} accepts ${clip.between.map((l) => `"${l}"`).join(", ")} as edges, and this artwork draws none of them, so there is no aperture to cut.`,
        { layer: clip.between[0], morphs: clip.morphs },
      );
      return disable();
    }
  }
  for (const [index, clip] of clips.entries()) {
    for (const leaf of leaves) {
      if (!clip.between.includes(leaf.label)) continue;
      const target = targetsByClip[index]!.find((t) => isAncestorOrSelf(doc!, t, leaf.element));
      if (target) {
        report(
          "clip-self-dependent",
          "error",
          `Clip ${clip.number}'s edge "${leaf.label}" is inside its own target "${effectiveLabel(doc, target)}"; an aperture cannot clip the edge that forms it.`,
          { layer: leaf.label, path: leaf.key, morphs: clip.morphs },
        );
        return disable();
      }
    }
  }

  type PartnerEnd = { own: Leaf } | { shape: Leaf; held: boolean } | undefined;
  for (const [group, entries] of schedules) {
    const groupClips = [...clips.entries()].filter(([, clip]) => clip.morphs[0] === recipeOfGroup.get(group)!.name);
    const byState = visibleIn.get(group)!;
    let carried = new Map<Leaf, Leaf>();
    for (let i = 0; i + 1 < entries.length; i++) {
      const a = entries[i]!;
      const b = entries[i + 1]!;
      if (stateKey(a.state) === stateKey(b.state)) continue;
      const va = byState.get(stateKey(a.state))!;
      const vb = byState.get(stateKey(b.state))!;
      const groupLeaves = leaves.filter((l) => l.group === group);
      const fromOnly = groupLeaves.filter((l) => visibleAt(l.element, va) && !visibleAt(l.element, vb));
      const toOnly = groupLeaves.filter((l) => !visibleAt(l.element, va) && visibleAt(l.element, vb));
      const transitions: MorphTransition[] = [];
      const edgeTracks = new Map<number, { edges: EdgeTrack[]; keys: string[]; homes: Leaf[]; reversedAll: boolean; forwardAll: boolean }>();
      const unpairedFrom: Leaf[] = [];
      const unpairedTo: Leaf[] = [];
      const edgeNodes = new Set<string>();
      const shape = (leaf: Leaf): LabelledShape | undefined => {
        const geometry = rootGeometry(leaf);
        return geometry ? { id: leaf.node, label: leaf.label, subpaths: geometry } : undefined;
      };
      const moves: { leaf: Leaf; from: PartnerEnd; to: PartnerEnd }[] = [];
      const carriedByName = new Map<Leaf, Leaf>();
      const nextCarried = new Map<Leaf, Leaf>();
      const moved = new Set<Leaf>();
      const arrive = (leaf: Leaf, from: PartnerEnd, partner: Leaf) => {
        const held = b.state !== REST;
        moves.push({ leaf, from, to: { shape: partner, held } });
        if (held) nextCarried.set(leaf, partner);
      };
      for (const leaf of fromOnly) {
        const list = partnersOf(leaf);
        const choice = list && partnerChoice(leaf, list, vb, group, centre(leaf));
        if (!list || choice === "name") continue;
        moved.add(leaf);
        if (choice) arrive(leaf, { own: leaf }, choice);
        else {
          reportMissingPartner(leaf, list);
          unpairedFrom.push(leaf);
        }
      }
      for (const leaf of toOnly) {
        const list = carried.has(leaf) ? undefined : partnersOf(leaf);
        const choice = list && partnerChoice(leaf, list, va, group, centre(leaf), carried.keys());
        if (!list || choice === "name") continue;
        moved.add(leaf);
        if (choice) moves.push({ leaf, from: { shape: choice, held: false }, to: { own: leaf } });
        else {
          reportMissingPartner(leaf, list);
          unpairedTo.push(leaf);
        }
      }
      for (const [leaf, partner] of carried) {
        const from = { shape: partner, held: true };
        if (visibleAt(leaf.element, vb)) {
          moved.add(leaf);
          moves.push({ leaf, from, to: { own: leaf } });
          continue;
        }
        const list = partnersOf(leaf)!;
        const choice = partnerChoice(leaf, list, vb, group, boxCentre(rootGeometry(partner)!));
        if (choice === "name") carriedByName.set(leaf, partner);
        else if (choice) arrive(leaf, from, choice);
        else {
          reportMissingPartner(leaf, list);
          moves.push({ leaf, from, to: undefined });
        }
      }
      const fromShapes = [
        ...fromOnly.filter((l) => !moved.has(l)).map(shape),
        ...[...carriedByName].map(([leaf, partner]) => ({ id: leaf.node, label: leaf.label, subpaths: rootGeometry(partner)! })),
      ].filter((s): s is LabelledShape => !!s);
      const toShapes = toOnly
        .filter((l) => !moved.has(l))
        .map(shape)
        .filter((s): s is LabelledShape => !!s);
      unpairedFrom.push(...fromOnly.filter((l) => !rootGeometry(l)));
      unpairedTo.push(...toOnly.filter((l) => !rootGeometry(l)));
      const byNode = new Map(leaves.filter((l) => l.live).map((l) => [l.node, l]));
      const pairing = pairShapes(fromShapes, toShapes);
      for (const d of pairing.diagnostics) {
        const [fewer, more] = [d.fromCount, d.toCount].sort((a, b) => a - b);
        report("pairing-count", "warning", `"${d.label}" has ${fewer} drawings in one pose and ${more} in the other; neither is a single drawing, so they cannot pair and each uses its fallback.`, { layer: d.label, ...ofGroup(group) });
      }
      for (const u of pairing.unpaired) {
        const leaf = byNode.get(u.shape.id)!;
        const partner = u.side === "from" ? carriedByName.get(leaf) : undefined;
        if (partner) moves.push({ leaf, from: { shape: partner, held: true }, to: undefined });
        else (u.side === "from" ? unpairedFrom : unpairedTo).push(leaf);
      }
      const homed = new Map<Leaf, { node: boolean; carriers: number }>();
      for (const pair of pairing.pairs) {
        yield;
        const from = byNode.get(pair.from.id)!;
        const to = byNode.get(pair.to.id)!;
        const partner = carriedByName.get(from);
        if (partner) {
          moves.push({ leaf: from, from: { shape: partner, held: true }, to: { own: to } });
          continue;
        }
        const blend: MorphBlend = policy(from, "blend");
        if (blend === "fade" || blend === "cut") {
          const spread = blend === "fade" ? takeSpread(from, [from, to], [from, to]) : undefined;
          spreadOn(nodeOf(from), spread);
          spreadOn(nodeOf(to), spread);
          transitions.push({ kind: blend, from: nodeOf(from), to: nodeOf(to), ...(spread ? { spread } : {}) });
          continue;
        }
        if (blend === "scale") {
          unpairedFrom.push(from);
          unpairedTo.push(to);
          continue;
        }
        const method = policy(from, "method");
        if (!method) {
          report("missing-method", "error", `"${from.label}" morphs but has no \`method\`, so it uses its fallback.`, { layer: from.label, path: [from.key, to.key].sort()[0], ...ofLeaf(from) });
          unpairedFrom.push(from);
          unpairedTo.push(to);
          continue;
        }
        const { morph, cacheKey, reversed } = morphFor(from, to, method);
        const { depth, label: depthLabel } = depthOf(from);
        const named = depthPose(depth, group);
        const shows = (pose: Record<string, boolean>) => visibleAt(from.element, pose) || visibleAt(to.element, pose);
        const endIn = (pose: Record<string, boolean>) =>
          visibleAt(to.element, pose) && !visibleAt(from.element, pose) ? to : from;
        const posed =
          named && depth !== MORPH_DEPTH_REST && !shows(named) ? drawingIn(named, from, group) : undefined;
        const placed = !!named && (shows(named) || !!posed);
        const home = posed ?? endIn(named && shows(named) ? named : restVisible);
        const space = elementSpace(home);
        if (!morph || !space) {
          unpairedFrom.push(from);
          unpairedTo.push(to);
          continue;
        }
        if (depth !== MORPH_DEPTH_REST) {
          const where = depthLabel ?? from.label;
          const { morphs } = ofGroup(group);
          const key = `${morphs[0]}\n${where}\n${depth}`;
          const use = depthUse.get(key) ?? { label: where, depth, groups: new Set<string>(), used: false, morphs };
          use.groups.add(group);
          use.used ||= placed;
          depthUse.set(key, use);
        }
        const slots = homed.get(home) ?? { node: false, carriers: 0 };
        homed.set(home, slots);
        let draw: string;
        if (isPath(home) && !posed && !slots.node) {
          slots.node = true;
          draw = nodeOf(home);
        } else {
          draw = carrierOf(home, slots.carriers++);
        }
        const ref = addFrames(cacheKey, morph, space, reversed);
        const { gradients, matched } = gradientBlends(from, to, home, draw, space);
        const paint = paintBlend(paintOf(from), paintOf(to), paintOf(home), matched);
        const sides = method === "match" ? overshootSides(paintOf(home), paintOf(from), paintOf(to), paint, matched) : undefined;
        const spread = takeSpread(from, [from, to], [home], { frames: [{ ref, leaf: home }] });
        spreadOn(draw, spread);
        transitions.push({
          kind: "morph",
          from: nodeOf(from),
          to: nodeOf(to),
          draw,
          shared: pair.shared,
          frames: ref,
          ...(paint ? { paint } : {}),
          ...(gradients.fill || gradients.stroke ? { gradients } : {}),
          ...(spread ? { spread } : {}),
          ...(sides ? { overshoot: sides } : {}),
        });
        for (const [clipIndex, clip] of groupClips) {
          if (!clip.between.includes(from.label)) continue;
          if (morph.tracks.length !== 1) {
            report("edge-compound", "error", `Clip ${clip.number}'s edge "${from.label}" is a compound drawing; an aperture edge must be one closed loop.`, { layer: from.label, path: from.key, morphs: clip.morphs });
            return disable();
          }
          const track = morph.tracks[0];
          if (!isBend(track)) {
            report("edge-not-bend", "error", `Clip ${clip.number}'s edge "${from.label}" does not morph with \`bend\`; aperture edges need two tapered tips to meet.`, { layer: from.label, path: from.key, morphs: clip.morphs });
            return disable();
          }
          const entry = edgeTracks.get(clipIndex) ?? { edges: [], keys: [], homes: [], reversedAll: true, forwardAll: true };
          entry.edges.push({ id: pair.trackId, label: from.label, track: reversed ? reversedBend(track) : track });
          entry.keys.push(cacheKey);
          entry.homes.push(home);
          if (reversed) entry.forwardAll = false;
          else entry.reversedAll = false;
          edgeTracks.set(clipIndex, entry);
          edgeNodes.add(from.node).add(to.node);
        }
      }
      for (const [, clip] of groupClips) {
        for (const leaf of [...fromOnly, ...toOnly]) {
          if (clip.between.includes(leaf.label) && !edgeNodes.has(leaf.node)) {
            report("edge-not-bend", "error", `Clip ${clip.number}'s edge "${leaf.label}" does not morph to a matching drawing, so it cannot bound an aperture.`, { layer: leaf.label, path: leaf.key, morphs: clip.morphs });
            return disable();
          }
        }
      }
      const shapes: Record<string, string> = table();
      const carryFrom: Record<string, string> = table();
      const carryTo: Record<string, string> = table();
      const carriedSpread: Record<string, number> = table();
      const slotsOf = (leaf: Leaf) => {
        const slots = homed.get(leaf) ?? { node: false, carriers: 0 };
        homed.set(leaf, slots);
        return slots;
      };
      const slot = (leaf: Leaf, node: boolean): string => {
        const slots = slotsOf(leaf);
        if (!node || !isPath(leaf) || slots.node) return carrierOf(leaf, slots.carriers++);
        slots.node = true;
        return nodeOf(leaf);
      };
      for (const { leaf, from, to } of moves) {
        yield;
        const space = elementSpace(leaf)!;
        const drawingAt = (end: Exclude<PartnerEnd, undefined>) => ("own" in end ? end.own : end.shape);
        const nodeAt = (end: Exclude<PartnerEnd, undefined>) => nodeOf(drawingAt(end));
        const painted = [...new Set([from, to].flatMap((end) => (!end ? [] : "own" in end ? [end.own] : [leaf])))];
        const carriedShapes = [from, to].flatMap((end) => (end && "shape" in end ? [end.shape] : []));
        let moveSpread: number | undefined | null = null;
        const spreadHere = (frames: { ref: MorphGeometryRef; leaf: Leaf }[] = []) =>
          moveSpread === null ? (moveSpread = takeSpread(leaf, painted, painted, { shapes: carriedShapes, frames })) : moveSpread;
        const carriedAt = (node: string) => {
          const spread = spreadHere();
          if (!spread) return;
          carriedSpread[node] = spread;
          spreadOn(node, spread);
        };
        const carry = (end: PartnerEnd, node: string, side: Record<string, string>) => {
          if (!end || !("shape" in end) || !end.held) return;
          side[node] = shapeIn(leaf, end.shape);
          const sources = carriedSources.get(side) ?? new Map<string, Leaf>();
          carriedSources.set(side, sources.set(node, leaf));
          carriedAt(node);
        };
        const onCarrier = (end: { shape: Leaf; held: boolean }, side: Record<string, string>) => {
          const node = slot(leaf, false);
          shapes[node] = shapeIn(leaf, end.shape);
          carry(end, node, side);
          carriedAt(node);
          return node;
        };
        const blend = policy(leaf, "blend");
        let action: MorphBlend | "hold" = !to ? (inTarget(leaf.element) ? "hold" : blend === "morph" ? policy(leaf, "fallback") : blend) : blend;
        let ref: MorphGeometryRef | undefined;
        const method = action === "morph" ? policy(leaf, "method") : undefined;
        if (action === "morph" && from && to) {
          const [a, b] = [drawingAt(from), drawingAt(to)];
          if (!method) {
            report("missing-method", "error", `"${leaf.label}" morphs but has no \`method\`, so it uses its fallback.`, { layer: leaf.label, path: [a.key, b.key].sort()[0], ...ofLeaf(leaf) });
          } else {
            const found = morphFor(a, b, method, leaf);
            if (found.morph) ref = addFrames(found.cacheKey, found.morph, space, found.reversed);
          }
          if (!ref) action = policy(leaf, "fallback");
        }
        if (action === "morph" && from && to && ref) {
          const draw = slot(leaf, true);
          const named = "own" in to && to.own !== leaf ? to.own : undefined;
          const blended = named ? gradientBlends(leaf, named, leaf, draw, space) : undefined;
          const paint = named ? paintBlend(paintOf(leaf), paintOf(named), paintOf(leaf), blended!.matched) : undefined;
          const sides = method !== "match" ? undefined : named ? overshootSides(paintOf(leaf), paintOf(leaf), paintOf(named), paint, blended!.matched) : true;
          const gradients = blended?.gradients;
          const spread = spreadHere([{ ref, leaf }]);
          spreadOn(draw, spread);
          transitions.push({
            kind: "morph",
            from: nodeAt(from),
            to: nodeAt(to),
            draw,
            shared: false,
            frames: ref,
            ...(paint ? { paint } : {}),
            ...(gradients?.fill || gradients?.stroke ? { gradients } : {}),
            partner: true,
            ...(spread ? { spread } : {}),
            ...(sides ? { overshoot: sides } : {}),
          });
          carry(from, draw, carryFrom);
          carry(to, draw, carryTo);
        } else if (action === "cut") {
          const start = from && ("own" in from ? from.own.node : onCarrier(from, carryFrom));
          const end = to && ("own" in to ? to.own.node : to.held ? slot(leaf, true) : undefined);
          if (end && to && "shape" in to) carry(to, end, carryTo);
          transitions.push({ kind: "cut", ...(start ? { from: start } : {}), ...(end ? { to: end } : {}) });
        } else if (action === "fade") {
          for (const end of [from, to]) if (end && "own" in end) slotsOf(end.own).node = true;
          const start = from && ("own" in from ? from.own.node : onCarrier(from, carryFrom));
          const end = to && ("own" in to ? to.own.node : onCarrier(to, carryTo));
          const spread = spreadHere();
          if (start) spreadOn(start, spread);
          if (end) spreadOn(end, spread);
          transitions.push({ kind: "fade", ...(start ? { from: start } : {}), ...(end ? { to: end } : {}), ...(spread ? { spread } : {}) });
        } else if (action === "scale") {
          const scaled = ([[from, "shrink"], [to, "grow"]] as const).flatMap(([end, direction]) => {
            if (!end) return [];
            const drawing = "own" in end ? end.own : end.shape;
            const frames = addFrames(`${drawing.key}:${direction}`, morphScale(rootGeometry(drawing)!, direction), "own" in end ? elementSpace(drawing)! : space, false);
            return [{ end, direction, frames }];
          });
          const spread = spreadHere(scaled.map(({ end, frames }) => ({ ref: frames, leaf: "own" in end ? end.own : leaf })));
          for (const { end, direction, frames } of scaled) {
            if ("own" in end) {
              const drawing = end.own;
              const draw = isPath(drawing) && !slotsOf(drawing).node ? slot(drawing, true) : slot(drawing, false);
              spreadOn(draw, spread);
              transitions.push({ kind: "scale", node: drawing.node, draw, direction, frames, ...(spread ? { spread } : {}) });
            } else {
              const node = onCarrier(end, direction === "shrink" ? carryFrom : carryTo);
              transitions.push({ kind: "scale", node, draw: node, direction, frames, ...(spread ? { spread } : {}) });
            }
          }
        } else if (action === "hold" && from && "shape" in from) {
          transitions.push({ kind: "hold", node: onCarrier(from, carryFrom) });
        }
      }
      const oneSided = (leaf: Leaf, side: "from" | "to") => {
        if (inTarget(leaf.element)) {
          transitions.push({ kind: "hold", node: nodeOf(leaf) });
          return;
        }
        const blend = policy(leaf, "blend");
        const action: MorphFallback = blend === "morph" ? policy(leaf, "fallback") : blend;
        if (action === "scale") {
          const geometry = rootGeometry(leaf);
          const space = elementSpace(leaf);
          if (geometry && space) {
            const direction = side === "from" ? "shrink" : "grow";
            const morph = morphScale(geometry, direction);
            const ref = addFrames(`${leaf.key}:${direction}`, morph, space, false);
            const slots = homed.get(leaf) ?? { node: false, carriers: 0 };
            homed.set(leaf, slots);
            const draw = isPath(leaf) ? nodeOf(leaf) : carrierOf(leaf, slots.carriers++);
            const spread = takeSpread(leaf, [leaf], [leaf], { frames: [{ ref, leaf }] });
            spreadOn(draw, spread);
            transitions.push({ kind: "scale", node: nodeOf(leaf), draw, direction, frames: ref, ...(spread ? { spread } : {}) });
            return;
          }
          if (!(isShape(leaf.element) && unreadableGeometry(leaf.element))) {
            report("unsupported-element", "warning", `"${leaf.label || leaf.key}" has no shape geometry to scale, so it fades.`, { layer: leaf.label, path: leaf.key, ...ofLeaf(leaf) });
          }
        }
        const kind = action === "scale" ? "fade" : action;
        const spread = kind === "fade" ? takeSpread(leaf, [leaf], [leaf]) : undefined;
        spreadOn(nodeOf(leaf), spread);
        transitions.push({ kind, ...(side === "from" ? { from: nodeOf(leaf) } : { to: nodeOf(leaf) }), ...(spread ? { spread } : {}) });
      };
      for (const leaf of unpairedFrom) oneSided(leaf, "from");
      for (const leaf of unpairedTo) oneSided(leaf, "to");

      const segmentClips: MorphSegment["clips"] = [];
      for (const [clipIndex, entry] of edgeTracks) {
        yield;
        const signature = [...entry.keys].sort().join("&");
        const reuse = apertureIndex.get(signature);
        let ref: MorphGeometryRef;
        const canonical = entry.forwardAll || entry.reversedAll;
        const known = canonical
          ? (geometryCache.get(`aperture:${signature}`) as { samples: number[][][]; edges: number[][][][]; loopKeys: string[][] } | undefined)
          : undefined;
        if (reuse !== undefined && canonical) {
          ref = { index: reuse, reversed: entry.reversedAll && !entry.forwardAll };
        } else if (known) {
          apertures.push(known.samples);
          apertureEdges.push(known.edges);
          apertureLoopKeys.push(known.loopKeys);
          ref = { index: apertures.length - 1, reversed: entry.reversedAll && !entry.forwardAll };
          apertureIndex.set(signature, apertures.length - 1);
        } else {
          const built = buildApertures(entry.edges);
          for (const d of built.diagnostics) {
            const code = d.code === "ambiguous" ? "aperture-ambiguous" : d.code === "unpaired-edge" ? "aperture-unpaired" : "aperture-degenerate";
            report(code, "error", `Clip ${clips[clipIndex]!.number}: ${d.message}`, { morphs: clips[clipIndex]!.morphs });
          }
          if (built.diagnostics.length || !built.apertures.length) {
            if (!built.diagnostics.length) {
              report("aperture-unpaired", "error", `Clip ${clips[clipIndex]!.number}'s edges do not meet at their tips, so they enclose no aperture.`, { morphs: clips[clipIndex]!.morphs });
            }
            return disable();
          }
          const raw: Point[][][] = [];
          const edges: number[][][][] = [];
          for (let s = 0; s < MORPH_BAKE_SAMPLES; s++) {
            const t = s / (MORPH_BAKE_SAMPLES - 1);
            raw.push(built.apertures.map((ap) => ap.loop(t)));
            edges.push(built.apertures.map((ap) => ap.bands(t).map((band) => band.flatMap(([x, y]) => [round(x), round(y)]))));
          }
          const samples: number[][][] = raw.map((loops) =>
            loops.map((loop, j) => {
              const points = Math.max(...raw.map((other) => other[j]!.length));
              return resampleLoop(loop, points).flatMap(([x, y]) => [round(x), round(y)]);
            }),
          );
          const reversed = entry.reversedAll && !entry.forwardAll;
          if (reversed) {
            samples.reverse();
            edges.reverse();
          }
          const loopKeys = built.apertures.map((ap) => ap.edgeIds.map((id) => entry.keys[entry.edges.findIndex((edge) => edge.id === id)]!));
          apertures.push(samples);
          apertureEdges.push(edges);
          apertureLoopKeys.push(loopKeys);
          ref = { index: apertures.length - 1, reversed };
          if (canonical) {
            apertureIndex.set(signature, apertures.length - 1);
            geometryCache.set(`aperture:${signature}`, { samples, edges, loopKeys });
          }
        }
        const frames: MorphClipFrames = { clip: clipIndex, loops: ref };
        segmentClips.push(frames);
        edgeHomes.set(frames, new Map(entry.keys.map((key, k) => [key, entry.homes[k]!])));
        clipHasFrames[clipIndex] = true;
        const table = apertures[ref.index]!;
        const [first, last] = ref.reversed ? [table[table.length - 1], table[0]] : [table[0], table[table.length - 1]];
        const atRest = a.state === REST ? first : b.state === REST ? last : undefined;
        if (atRest && !restLoopsAtRest[clipIndex]) {
          restLoops[clipIndex] = atRest;
          restLoopsAtRest[clipIndex] = true;
        } else if (!restLoops[clipIndex]) {
          restLoops[clipIndex] = first;
        }
      }
      segments.push({
        group,
        from: { offset: a.offset, state: a.state === REST ? restName(group) : a.state },
        to: { offset: b.offset, state: b.state === REST ? restName(group) : b.state },
        transitions,
        clips: segmentClips,
        ...(Object.keys(shapes).length ? { shapes } : {}),
        ...(Object.keys(carryFrom).length || Object.keys(carryTo).length
          ? { carry: { ...(Object.keys(carryFrom).length ? { from: carryFrom } : {}), ...(Object.keys(carryTo).length ? { to: carryTo } : {}) } }
          : {}),
        ...(Object.keys(carriedSpread).length ? { spread: carriedSpread } : {}),
      });
      carried = nextCarried;
    }
  }
  for (const { label, depth, groups, used, morphs } of depthUse.values()) {
    if (used) continue;
    const pose = parseMorphDepth(depth);
    const group = pose && pose !== MORPH_DEPTH_REST ? pose.group : "";
    const others = [...groups].filter((g) => g !== group);
    report(
      "depth-ignored",
      "warning",
      others.length === groups.size
        ? `"${label}" changes with ${others.map((g) => `\`${g}\``).join(" and ")}, not \`${group}\`, so \`depth = "${depth}"\` does not apply and it keeps its place in the rest pose.`
        : `\`depth = "${depth}"\` draws none of the moving shapes of "${label}", so they keep their place in the rest pose.`,
      { layer: label, morphs },
    );
  }
  for (const { label, spread, morphs, used } of spreadUse.values()) {
    if (used || !leaves.some((leaf) => labelledAny(leaf.element, [label]))) continue;
    report(
      "spread-ignored",
      "warning",
      `"${label}" sets \`spread = "${spread}px"\`, but none of its drawings is drawn between poses or carried to a partner's pose, so it changes nothing.`,
      { layer: label, morphs },
    );
  }
  for (const [index, clip] of clips.entries()) {
    if (!clipHasFrames[index]) {
      report("edge-missing", "error", `Clip ${clip.number}'s edges (${clip.between.map((l) => `"${l}"`).join(", ")}) never move in this variant, so there is no aperture to cut.`, { layer: clip.between[0], morphs: clip.morphs });
      return disable();
    }
  }
  for (const [index, clip] of clips.entries()) {
    if (restLoopsAtRest[index]) continue;
    yield;
    const drawnTargets = leaves.filter((leaf) => labelledAny(leaf.element, clip.targets) && visibleAt(leaf.element, restVisible));
    if (drawnTargets.length === 0) {
      restLoops[index] = [];
      continue;
    }
    const edges: EdgeTrack[] = [];
    for (const leaf of leaves) {
      if (!clip.between.includes(leaf.label) || !visibleAt(leaf.element, restVisible)) continue;
      const geometry = rootGeometry(leaf);
      const result = geometry ? morphSubpaths(geometry, geometry, { method: "bend", stillTolerance: -1 }) : undefined;
      const track = result?.ok && result.morph.tracks.length === 1 ? result.morph.tracks[0] : undefined;
      if (!isBend(track)) {
        report("edge-not-bend", "error", `Clip ${clip.number}'s edge "${leaf.label}" as the rest pose draws it does not morph with \`bend\`, so the rest's opening cannot be cut; aperture edges need two tapered tips to meet.`, { layer: leaf.label, morphs: clip.morphs });
        return disable();
      }
      edges.push({ id: leaf.node, label: leaf.label, track });
    }
    const edgeBoxes = leaves
      .filter((leaf) => clip.between.includes(leaf.label) && visibleAt(leaf.element, restVisible))
      .map((leaf) => hullBox(rootGeometry(leaf) ?? []));
    for (const leaf of drawnTargets) {
      const geometry = rootGeometry(leaf);
      if (!geometry) {
        report("edge-missing", "error", `Clip ${clip.number}'s target "${leaf.label}" is drawn in the rest pose with geometry the bake cannot read, so whether the clip's edges surround it cannot be checked.`, { layer: leaf.label, morphs: clip.morphs });
        return disable();
      }
      const contours = geometry.map((subpath) => hullBox([subpath]));
      if (contours.every((box) => !box || edgeBoxes.some((edge) => edge && boxesMeet(edge, box)))) continue;
      report("edge-missing", "error", `Clip ${clip.number}'s target "${leaf.label}" is drawn in the rest pose with a part none of the clip's edges surround, so the rest has no opening for it.`, { layer: leaf.label, morphs: clip.morphs });
      return disable();
    }
    const lone = new Set(
      buildApertures(edges).diagnostics.flatMap((d) => (d.code === "unpaired-edge" ? d.edgeIds : [])),
    );
    const facing = edges.filter((edge) => !lone.has(edge.id));
    if (facing.length === 0) {
      restLoops[index] = [];
      continue;
    }
    const built = buildApertures(facing);
    for (const d of built.diagnostics) {
      const code = d.code === "ambiguous" ? "aperture-ambiguous" : d.code === "unpaired-edge" ? "aperture-unpaired" : "aperture-degenerate";
      report(code, "error", `Clip ${clip.number}, in the rest pose: ${d.message}`, { morphs: clip.morphs });
    }
    if (built.diagnostics.length || !built.apertures.length) {
      if (!built.diagnostics.length) {
        report("aperture-unpaired", "error", `Clip ${clip.number}'s edges in the rest pose do not meet at their tips, so they enclose no opening.`, { morphs: clip.morphs });
      }
      return disable();
    }
    restLoops[index] = built.apertures.map((aperture) => aperture.loop(0).flatMap(([x, y]) => [round(x), round(y)]));
  }

  const clipTargets: MorphClipTarget[] = [];
  const targetOf = new Map<string, Element>();
  const wrappers = new Map<Element, Wrapper[]>();
  let clipSerial = 0;
  const freshId = (base: string) => {
    let id = base;
    while (doc!.byId.has(id) || doc!.byId.has(`${id}${APERTURE_REACH_ID_SUFFIX}`)) id = `${base}-${++clipSerial}`;
    return id;
  };
  for (const [clipIndex, targets] of targetsByClip.entries()) {
    for (const target of targets) {
      if (!allLeaves.some((leaf) => isAncestorOrSelf(doc!, target, leaf))) continue;
      const parentSpace = doc.info.get(target)?.parent?.rootFromChildren ?? null;
      const matrix = parentSpace ? invert(parentSpace) : null;
      if (!matrix) {
        report("unsupported-transform", "error", `Clip ${clips[clipIndex]!.number}'s target "${effectiveLabel(doc, target)}" sits in a coordinate space this bake cannot map an aperture into.`, { morphs: clips[clipIndex]!.morphs });
        return disable();
      }
      const id = freshId(`morph-clip-${clipIndex}-${clipSerial++}`);
      const list = wrappers.get(target) ?? [];
      list.push({ clip: clipIndex, id, matrix, space: parentSpace! });
      wrappers.set(target, list);
      const spread = clips[clipIndex]?.spread;
      clipTargets.push({ clip: clipIndex, aperture: `${prefix}${id}`, matrix: [...matrix], ...(spread === undefined ? {} : { spread }) });
      targetOf.set(`${prefix}${id}`, target);
    }
  }
  const paintIndex = new Map(leaves.map((leaf, index) => [leaf.element, index]));
  const lastPainted = (target: Element) =>
    Math.max(-1, ...leaves.filter((leaf) => isAncestorOrSelf(doc!, target, leaf.element)).map((leaf) => paintIndex.get(leaf.element)!));
  for (const segment of segments) {
    for (const frames of segment.clips) {
      const homes = edgeHomes.get(frames) ?? new Map<string, Leaf>();
      const loopKeys = apertureLoopKeys[frames.loops.index] ?? [];
      const reach: { aperture: string; loops: number[] }[] = [];
      for (const { clip, aperture } of clipTargets) {
        if (clip !== frames.clip) continue;
        const last = lastPainted(targetOf.get(aperture)!);
        const above = (key: string) => {
          const home = homes.get(key);
          return !!home && paintIndex.get(home.element)! > last;
        };
        const loops = loopKeys.flatMap((keys, j) => (keys.length > 0 && keys.every(above) ? [j] : []));
        if (loops.length) reach.push({ aperture, loops });
      }
      if (reach.length) frames.reach = reach;
    }
  }
  const apertureBounds = clips.map(() => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, widest: 0 }));
  const bound = (clip: number, loops: readonly number[][]) => {
    const box = apertureBounds[clip]!;
    for (const flat of loops) {
      box.widest = Math.max(box.widest, loopArea(flat));
      for (let i = 0; i + 1 < flat.length; i += 2) {
        box.minX = Math.min(box.minX, flat[i]!);
        box.maxX = Math.max(box.maxX, flat[i]!);
        box.minY = Math.min(box.minY, flat[i + 1]!);
        box.maxY = Math.max(box.maxY, flat[i + 1]!);
      }
    }
  };
  for (const segment of segments) {
    for (const { clip, loops } of segment.clips) {
      for (const sample of apertures[loops.index]!) bound(clip, sample);
    }
  }
  for (const [clip, loops] of restLoops.entries()) {
    if (loops) bound(clip, loops);
  }
  const rooted = ({ clip, matrix, space }: Wrapper): boolean => {
    if (isIdentity(matrix)) return true;
    const { minX, minY, maxX, maxY } = apertureBounds[clip]!;
    const size = Math.max(Math.abs(minX), Math.abs(minY), Math.abs(maxX), Math.abs(maxY), ...[matrix, space].flatMap((m) => [Math.abs(m[4]), Math.abs(m[5])]));
    return 2 ** -24 * conditionOf(space) * size <= ROOTED_ERROR_FRACTION * Math.max(maxX - minX, maxY - minY);
  };
  for (const [index, clip] of clips.entries()) {
    if (clip.spread === undefined || ![...wrappers.values()].flat().some((wrapper) => wrapper.clip === index && !rooted(wrapper))) continue;
    report(
      "spread-ignored",
      "warning",
      `Clip ${clip.number}'s opening is cut as a clip path in a target's coordinate space, so \`spread = "${clip.spread}px"\` does not apply to it.`,
      { layer: clip.between[0], morphs: clip.morphs },
    );
  }
  const apertureElement = (wrapper: Wrapper): Element => {
    const { id, clip, matrix } = wrapper;
    const loops = restLoops[clip] ?? [];
    if (!rooted(wrapper)) {
      return {
        tagName: "clipPath",
        attributes: { id, clipPathUnits: "userSpaceOnUse" },
        children: [{ tagName: "path", attributes: { transform: exactAffine(matrix), d: loopsPathData(loops) }, children: [] }],
      };
    }
    const { minX, minY, maxX, maxY, widest } = apertureBounds[clip]!;
    const pad = Math.max(maxX - minX, maxY - minY);
    const open = loops.filter((flat) => loopArea(flat) > CLOSED_FRACTION * widest);
    const spread = clips[clip]?.spread ?? APERTURE_REACH;
    const path = (d: string, reach: boolean): Element => ({
      tagName: "path",
      attributes: {
        style: `fill:#fff;fill-opacity:1;fill-rule:nonzero;${reach && spread !== 0 ? spreadStroke(spread).map(([name, value]) => `${name}:${value}`).join(";") : "stroke:none"};visibility:visible;vector-effect:non-scaling-stroke`,
        d,
      },
      children: [],
    });
    const all = open.length === loops.length;
    return {
      tagName: "mask",
      attributes: {
        id,
        maskUnits: "userSpaceOnUse",
        x: `${minX - pad}`,
        y: `${minY - pad}`,
        width: `${maxX - minX + 2 * pad}`,
        height: `${maxY - minY + 2 * pad}`,
      },
      children: [path(loopsPathData(loops), all && open.length > 0), ...(all || !open.length || spread === 0 ? [] : [path(loopsPathData(open), true)])],
    };
  };
  const wrap = (element: Element) => (clone: Element): Element => {
    let out = clone;
    for (const wrapper of wrappers.get(element) ?? []) {
      const { id, matrix, space } = wrapper;
      out = !rooted(wrapper)
        ? { tagName: "g", attributes: { "clip-path": `url(#${id})` }, children: [out] }
        : isIdentity(matrix)
          ? { tagName: "g", attributes: { mask: `url(#${id})` }, children: [out] }
          : {
              tagName: "g",
              attributes: { transform: exactAffine(matrix), mask: `url(#${id})` },
              children: [{ tagName: "g", attributes: { transform: exactAffine(space) }, children: [out] }],
            };
    }
    return out;
  };

  const rest = (() => {
    const root = cloneElement(doc.root, false);
    const copy = (element: Element, into: Element) => {
      for (const child of element.children) {
        if (!child || typeof child !== "object") {
          into.children.push(child);
          continue;
        }
        const entry = doc!.info.get(child);
        if (entry?.key !== undefined && !restVisible[entry.key]) continue;
        const clone = cloneElement(child, false);
        copy(child, clone);
        into.children.push(wrappers.has(child) ? wrap(child)(clone) : clone);
      }
    };
    copy(doc.root, root);
    const defs: Element = { tagName: "defs", attributes: {}, children: [] };
    for (const [, list] of wrappers) for (const w of list) defs.children.push(apertureElement(w));
    if (defs.children.length) root.children.unshift(defs);
    return serialize(root);
  })();

  const runs: { live: boolean; leaves: Leaf[] }[] = [];
  for (const leaf of leaves) {
    const last = runs[runs.length - 1];
    if (last && last.live === leaf.live) last.leaves.push(leaf);
    else runs.push({ live: leaf.live, leaves: [leaf] });
  }
  for (const id of carriers.size ? partClosure(doc, leaves.map((leaf) => leaf.element)) : []) {
    const target = doc.byId.get(id)!;
    const carried = drawnLeaves(doc, target).some((element) => {
      const leaf = leafOf.get(element);
      return !!leaf && carriers.has(leaf);
    });
    if (!carried) continue;
    report(
      "unsupported-element",
      "error",
      `"${id}" is drawn again by reference, but the morph moves it on a copy the reference cannot follow, so this variant shows without the morph.`,
      { ...(keyOf(target) === undefined ? {} : { path: keyOf(target)! }) },
    );
    return disable();
  }
  if (runs.length > 1) {
    const runOf = new Map<Element, number>();
    runs.forEach((run, index) => run.leaves.forEach((leaf) => runOf.set(leaf.element, index)));
    for (const [index, run] of runs.entries()) {
      for (const id of partClosure(doc, run.leaves.map((leaf) => leaf.element))) {
        const target = doc.byId.get(id)!;
        const drawn = drawnLeaves(doc, target).filter((leaf) => runOf.has(leaf));
        const parts = new Set(drawn.map((leaf) => runOf.get(leaf)!));
        const split = parts.has(index) && parts.size > 1;
        const stillCopy = drawn.some((leaf) => moving.has(leaf) && runOf.get(leaf) !== index);
        if (split || stillCopy) {
          report(
            "unsupported-element",
            "error",
            `"${id}" is drawn again by reference, but the morph would ${split ? "split it between parts" : "leave that copy standing still"}, so this variant shows without the morph.`,
            { ...(keyOf(target) === undefined ? {} : { path: keyOf(target)! }) },
          );
          return disable();
        }
      }
    }
  }
  const markupOf = new Map<string, Leaf>();
  for (const leaf of leaves) if (leaf.live) markupOf.set(leaf.node, leaf);
  for (const [leaf, list] of carriers) for (const node of list) markupOf.set(node, leaf);
  const spreads: Record<string, MorphSpreadNode> = table();
  const spreadMasks: { id: string; leaf: Leaf; spread: number }[] = [];
  let spreadSerial = 0;
  for (const [node, { grow, shrink }] of spreadNodes) {
    const leaf = markupOf.get(node)!;
    const record: MorphSpreadNode = { outline: closedPathData(localGeometry(leaf.element) ?? []) };
    if (shrink !== undefined && fillRule(doc, leaf.element) === "evenodd") record.evenodd = true;
    if (shrink !== undefined) {
      let id = `morph-spread-${spreadSerial++}`;
      while (doc.byId.has(id)) id = `morph-spread-${spreadSerial++}`;
      spreadMasks.push({ id, leaf, spread: shrink });
      record.mask = `${prefix}${id}`;
    }
    const fill = grow ? growFillOf(leaf, true) : undefined;
    if (fill) record.grow = fill;
    spreads[node] = record;
  }
  const spreadMask = ({ id, leaf, spread }: (typeof spreadMasks)[number]): Element => ({
    tagName: "mask",
    attributes: { id },
    children: [
      {
        tagName: "path",
        attributes: {
          style: `fill:#fff;fill-opacity:1;fill-rule:nonzero;${spreadStroke(spread).map(([name, value]) => `${name}:${value}`).join(";")};visibility:visible;vector-effect:non-scaling-stroke`,
          d: closedPathData(localGeometry(leaf.element) ?? []),
        },
        children: [],
      },
    ],
  });
  const missing = new Set<string>();
  const parts: MorphPart[] = runs.map((run) => {
    const keep = new Set(run.leaves.map((l) => l.element));
    const extra = new Map<Element, (clone: Element) => Element>();
    const used: Wrapper[] = [];
    if (run.live) {
      for (const leaf of run.leaves) {
        extra.set(leaf.element, (clone) => {
          clone.attributes["data-morph"] = leaf.node;
          delete clone.attributes["display"];
          setStyleProperty(clone, "display", visibleAt(leaf.element, restVisible) ? undefined : "none");
          const place = (element: Element) => (wrappers.has(leaf.element) ? wrap(leaf.element)(element) : element);
          const copies = carriers.get(leaf) ?? [];
          if (!copies.length) return place(clone);
          return {
            tagName: "g",
            attributes: {},
            children: [
              place(clone),
              ...copies.map((node) => {
                const copy = cloneElement(clone);
                const unnamed = (element: Element) => {
                  delete element.attributes["id"];
                  for (const child of element.children) if (child && typeof child === "object") unnamed(child);
                };
                unnamed(copy);
                if (!isPath(leaf)) convertToPath(copy, pathData(localGeometry(leaf.element) ?? []));
                copy.attributes["data-morph"] = node;
                setStyleProperty(copy, "display", "none");
                return place(copy);
              }),
            ],
          };
        });
      }
      for (const [target, list] of wrappers) {
        if (!run.leaves.some((l) => isAncestorOrSelf(doc!, target, l.element))) continue;
        used.push(...list);
        const prior = extra.get(target);
        if (!prior) extra.set(target, wrap(target));
      }
      for (const [target, label] of motionOf) {
        if (!run.leaves.some((l) => isAncestorOrSelf(doc!, target, l.element))) continue;
        const prior = extra.get(target);
        extra.set(target, (clone) => ({
          tagName: "g",
          attributes: { "data-morph-motion": label, style: MORPH_MOTION_WRAPPER_STYLE },
          children: [prior ? prior(clone) : clone],
        }));
      }
    }
    const { root, ids } = extractTree(doc!, keep, { extra, missing });
    const copies = run.live ? [...gradientCopies.values()].filter((copy) => keep.has(copy.home.element)) : [];
    const masks = run.live ? spreadMasks.filter((mask) => keep.has(mask.leaf.element)) : [];
    if (used.length || copies.length || masks.length) {
      const defs: Element = {
        tagName: "defs",
        attributes: {},
        children: [...used.map((w) => apertureElement(w)), ...copies.map((copy) => gradientCopy(copy.id, copy.gradient)), ...masks.map(spreadMask)],
      };
      root.children.unshift(defs);
      for (const w of used) ids.add(w.id);
      for (const copy of copies) ids.add(copy.id);
      for (const mask of masks) ids.add(mask.id);
    }
    namespaceTree(root, prefix, ids);
    return { kind: run.live ? "live" : "static", svg: serialize(root) };
  });
  for (const id of missing) {
    report("resource-missing", "warning", `The artwork refers to \`#${id}\`, which it does not define.`);
  }

  const visibility: MorphArtifact["visibility"] = table();
  const scheduleOut: MorphArtifact["schedules"] = table();
  const groupsOut: MorphArtifact["groups"] = table();
  const restsOut: Record<string, string> = table();
  for (const [group, entries] of schedules) {
    groupsOut[group] = recipeOfGroup.get(group)!.name;
    const byState = visibleIn.get(group)!;
    const states: Record<string, string[]> = table();
    for (const [state, visible] of byState) {
      states[state || restName(group)] = leaves
        .filter((l) => l.live && l.group === group && visibleAt(l.element, visible))
        .map(nodeOf);
    }
    visibility[group] = states;
    scheduleOut[group] = entries.map((e) => ({ offset: e.offset, state: e.state === REST ? restName(group) : e.state }));
    restsOut[group] = restName(group);
  }

  const paintPoses = paintPosesOf();
  const root = doc.root.attributes;
  return {
    format: MORPH_BAKE_FORMAT,
    key: input.key,
    morphs: morphNames,
    groups: groupsOut,
    ...(input.variant === undefined ? {} : { variant: input.variant }),
    status: "live",
    ...(root["viewBox"] === undefined ? {} : { viewBox: root["viewBox"] }),
    ...(root["preserveAspectRatio"] === undefined ? {} : { preserveAspectRatio: root["preserveAspectRatio"] }),
    ...(root["width"] === undefined ? {} : { width: root["width"] }),
    ...(root["height"] === undefined ? {} : { height: root["height"] }),
    rest,
    idPrefix: prefix,
    parts,
    visibility,
    rests: restsOut,
    schedules: scheduleOut,
    segments,
    frames,
    apertures,
    apertureEdges,
    clipTargets,
    ...(paintPoses.length ? { paints: paintPoses } : {}),
    ...(Object.keys(spreads).length ? { spreads } : {}),
    diagnostics,
  };
}

export function bakeMorphArtifact(input: MorphBakeInput, options?: MorphBakeOptions): MorphArtifact {
  const steps = bakeSteps(input, options);
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}

const macrotask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export class MorphBakeTurns {
  protected started?: number;
  protected queue: Promise<void> = Promise.resolve();

  constructor(
    protected milliseconds: number,
    protected now: () => number = () => performance.now(),
  ) {}

  get over(): boolean {
    const now = this.now();
    this.started ??= now;
    return now - this.started >= this.milliseconds;
  }

  async next() {
    this.queue = this.queue.then(macrotask);
    await this.queue;
    this.started = this.now();
  }
}

export async function bakeMorphArtifactAsync(
  input: MorphBakeInput,
  options: MorphBakeOptions & { signal?: AbortSignal; yieldEvery?: number; turns?: MorphBakeTurns } = {},
): Promise<MorphArtifact> {
  const steps = bakeSteps(input, options);
  const every = Math.max(1, options.yieldEvery ?? 4);
  let count = 0;
  for (;;) {
    if (options.turns?.over) await options.turns.next();
    options.signal?.throwIfAborted();
    const next = steps.next();
    if (next.done) return next.value;
    if (!options.turns && ++count % every === 0) await macrotask();
  }
}
