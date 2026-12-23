import { readSparkleSelector, SHOWING_STATE } from "./sparkleSelector.js";

interface SelectorTests {
  anchor: Map<string, string>;
  subject: Map<string, string>;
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
    return { anchor, subject };
  });
}

const contradict = (a: Map<string, string>, b: Map<string, string>): boolean =>
  [...a].some(([name, value]) => b.has(name) && b.get(name) !== value);

export function neverMatchTogether(a: readonly string[], b: readonly string[]): boolean {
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

export const addsNoSpecificity = (selector: string): boolean => {
  const { items, refused } = readSparkleSelector(selector);
  return !refused && items.every((item) => item.replace(WEIGHTLESS, "").trim() === "");
};
