import { getSparklePropertyName } from "../../../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import {
  readSparkleSelector,
  SHOWING_STATE,
} from "../../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { setStructField } from "../../../program/StructDefinition";
import { ErrorType } from "../../types/Error";
import type { LowerContext } from "../context";
import type { InkDiagnostic } from "../types";
import { makeSource } from "../weave/debugMetadata";
import type { ConfigField } from "./configDefineEval";
import { ConfigVariable } from "./defineScalars";
import { newSource, type SourceSpan, type StructSource } from "./structSource";

type StyleBlock = Record<string, unknown>;

interface Declaration {
  path: string[];
  key: string;
  name: string;
  order: number;
  place: number;
}

interface SelectorTests {
  anchor: Map<string, string>;
  subject: Map<string, string>;
  onAnchor: boolean;
}

const isStyleBlock = (value: unknown): value is StyleBlock =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  !(value instanceof ConfigVariable) &&
  !("$name" in value);

export function placeStyleField(holder: StyleBlock, key: string, value: unknown): void {
  delete holder[key];
  setStructField(holder, key, value);
}

export function mergeStyleField(
  holder: StyleBlock,
  key: string,
  value: unknown,
  sources: WeakMap<object, StructSource>,
): void {
  const earlier = Object.hasOwn(holder, key) ? holder[key] : undefined;
  if (!isStyleBlock(earlier) || !isStyleBlock(value)) {
    placeStyleField(holder, key, value);
    return;
  }
  const merged: StyleBlock = {};
  for (const [k, v] of Object.entries(earlier)) setStructField(merged, k, v);
  for (const [k, v] of Object.entries(value)) mergeStyleField(merged, k, v, sources);
  const before = sources.get(earlier);
  const after = sources.get(value);
  sources.set(merged, {
    ...newSource(after?.line),
    keys: new Map([...(before?.keys ?? []), ...(after?.keys ?? [])]),
    values: new Map([...(before?.values ?? []), ...(after?.values ?? [])]),
    lines: new Map([...(before?.lines ?? []), ...(after?.lines ?? [])]),
  });
  placeStyleField(holder, key, merged);
}

const pathId = (path: readonly string[]): string => JSON.stringify(path);

function placesOf(body: StyleBlock): Map<string, number> {
  const places = new Map<string, number>();
  const visit = (block: StyleBlock, path: string[]) => {
    for (const [key, value] of Object.entries(block)) {
      const at = [...path, key];
      if (isStyleBlock(value)) visit(value, at);
      else places.set(pathId(at), places.size);
    }
  };
  visit(body, []);
  return places;
}

const COMPOUND = String.raw`(?:&|\.[\w-]+|\[[^\[\]"']*(?:"[^"\\]*"|'[^'\\]*')?\]|@theme\(\w+\)|::?[\w-]+(?:\([^()]*\))?)+`;
const ANCHORED_COMPOUND = new RegExp(`^(?=[&[:@])${COMPOUND}$`);
const LAST_COMPOUND = new RegExp(`(?:^|[\\s>+~])(${COMPOUND})$`);
const COMPOUND_PART = /\[([^\[\]"'=~|^$*\s]+)=("[^"\\]*"|'[^'\\]*'|[^\[\]"'\\\s]+)\]|@(theme)\((\w+)\)|:[\w-]+\([^()]*\)/g;

function compoundTests(compound: string): Map<string, string> {
  const tests = new Map<string, string>();
  for (const [, attribute, value, theme, scheme] of compound.matchAll(COMPOUND_PART)) {
    if (attribute) tests.set(attribute, value!.replace(/^["']|["']$/g, "").toLowerCase());
    if (theme) tests.set(`@${theme}`, scheme!);
  }
  return tests;
}

function selectorTests(selector: string): SelectorTests[] {
  const { items, gameWideStates } = readSparkleSelector(selector);
  return items.map((item, index) => {
    const text = item.trim();
    const onAnchor = text === "" || ANCHORED_COMPOUND.test(text);
    const subject = compoundTests(onAnchor ? text : (LAST_COMPOUND.exec(text)?.[1] ?? ""));
    const anchor = new Map(onAnchor ? subject : []);
    for (const { state, name, item: at } of gameWideStates) {
      if (at === index && state !== SHOWING_STATE) {
        anchor.set(`@${state}`, name.toLowerCase());
        subject.set(`@${state}`, name.toLowerCase());
      }
    }
    return { anchor, subject, onAnchor };
  });
}

const contradict = (a: Map<string, string>, b: Map<string, string>): boolean =>
  [...a].some(([name, value]) => b.has(name) && b.get(name) !== value);

function neverMatchTogether(a: readonly string[], b: readonly string[]): boolean {
  const everyPair = (
    left: SelectorTests[],
    right: SelectorTests[],
    side: "anchor" | "subject",
  ): boolean =>
    left.length > 0 &&
    right.length > 0 &&
    left.every((l) => right.every((r) => contradict(l[side], r[side])));
  const [firstA, firstB] = [selectorTests(a[0]!), selectorTests(b[0]!)];
  if (everyPair(firstA, firstB, "anchor")) return true;
  return a.length === 1 && b.length === 1 && everyPair(firstA, firstB, "subject");
}

const WEIGHTLESS = /@theme\(\w+\)|:where\((?:[^()]|\([^()]*\))*\)|&/g;

const addsNoSpecificity = (selector: string): boolean => {
  const { items, refused } = readSparkleSelector(selector);
  return !refused && items.every((item) => item.replace(WEIGHTLESS, "").trim() === "");
};

const covers = (name: string, other: string): boolean =>
  other === name || other.startsWith(`${name}-`);

export function reportReorderedStyleBlocks(
  fields: readonly ConfigField[],
  body: StyleBlock,
  dropped: ReadonlySet<ConfigField> | undefined,
  ctx: LowerContext,
  diagnostics: InkDiagnostic[],
): void {
  const blocks = new Map<string, { order: number; keySpan: SourceSpan }[]>();
  const written = new Map<string, Omit<Declaration, "place">>();
  let order = 0;
  let repeats = false;
  const visit = (members: readonly ConfigField[], path: string[]) => {
    for (const field of members) {
      if (field.kind !== "field" || dropped?.has(field)) continue;
      const { key, keySpan, value } = field;
      const at = [...path, key];
      const id = pathId(at);
      if (value.kind === "table") {
        const known = blocks.get(id);
        if (known) {
          repeats = true;
          known.push({ order, keySpan });
        } else {
          blocks.set(id, [{ order, keySpan }]);
        }
        visit(value.fields, at);
      } else {
        written.set(id, { path, key, name: getSparklePropertyName(key), order });
      }
      order += 1;
    }
  };
  visit(fields, []);
  if (!repeats) return;

  const places = placesOf(body);
  const declarations: Declaration[] = [];
  for (const [id, declaration] of written) {
    const place = places.get(id);
    if (place !== undefined) declarations.push({ ...declaration, place });
  }
  declarations.sort((a, b) => a.order - b.order);

  const reported = new Set<SourceSpan>();
  declarations.forEach((earlier, index) => {
    for (const between of declarations.slice(index + 1)) {
      if (between.place > earlier.place) continue;
      const wide = covers(earlier.name, between.name);
      if (!wide && !covers(between.name, earlier.name)) continue;
      const contested = wide ? between.name : earlier.name;
      const holder = pathId(earlier.path);
      const settled = declarations.some(
        (later) =>
          later.order > between.order &&
          covers(later.name, contested) &&
          pathId(later.path) === holder,
      );
      if (settled) continue;
      let depth = 0;
      while (depth < between.path.length && between.path[depth] === earlier.path[depth]) depth += 1;
      const ownPath = earlier.path.slice(depth);
      const betweenPath = between.path.slice(depth);
      if (ownPath.length === 0) continue;
      if (
        betweenPath.length === 0
          ? !ownPath.every(addsNoSpecificity)
          : neverMatchTogether(ownPath, betweenPath)
      ) {
        continue;
      }
      const repeat = blocks
        .get(pathId(earlier.path.slice(0, depth + 1)))
        ?.find((block) => block.order > between.order);
      if (!repeat || reported.has(repeat.keySpan)) continue;
      reported.add(repeat.keySpan);
      const selector = `\`(${ownPath[0]})\``;
      const rival =
        betweenPath.length === 0
          ? `\`${between.key}\` is set outside them`
          : `\`(${betweenPath[0]})\` also sets \`${between.key}\``;
      diagnostics.push({
        message: `${selector} is written more than once, and between its blocks ${rival}. The blocks are read as one block in the place of the last one, so \`${earlier.key}\` from the earlier block is read after that \`${between.key}\`. Write ${selector} as one block to settle which value applies.`,
        severity: ErrorType.Warning,
        source: makeSource(repeat.keySpan.from, repeat.keySpan.to, ctx),
      });
    }
  });
}
