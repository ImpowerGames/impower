import { BASELINE_NOTE, defineBaselinedRule, type Finding } from "../utils/baseline.ts";
import { getGrammarIndex, type GrammarIndex } from "../utils/grammar-index.ts";
import { isSwitch, namedReading, ruleReadings, type RuleReading } from "../utils/rule-readings.ts";
import { findPair } from "../utils/yaml-ast.ts";
import { compiled } from "./scoped-end-has-bailout.ts";

export const UNREAD_TOKEN = "LuauUnreadToken";
const BLOCK_BODY = "LuauBlockBody";

const CLOSERS = ["end", "until", ")", "]", "}", ">>", ">"];
const ORDINARY = ["a", "x1", "7", "+", "\"s\"", "then", ","];
const PREFIXES = ["", " ", "\t", "x", "x ", ")"];

export const EXEMPT: readonly { names: RegExp; reason: string }[] = [
  {
    names: /^LuauSparkdown/,
    reason:
      "Luau read at story scope: a narrative body tiles with story text already, and an `&` statement reads what its rules cannot with `LuauInvalidStatementToken` and ends at its line, where only a bracket, which is the tiled Luau rule, carries it on",
  },
  {
    names: /^Luau(?:Layout|Component)$|^LuauSparkle(?!HandlerClosure$)/,
    reason: "an interface block (a layout or component) or a part of one, whose lines are the entries its lowerer reads, not Luau statements",
  },
  {
    names: /^Luau(?:InterpolatedStringExpression|DoubleQuotedStringInterpolation|FunctionCallShorthand|DoubleQuotedFunctionCallShorthand)$/,
    reason: "Sparkdown's interpolation in story text or a double-quoted string, where an unclosed brace would take the story after it",
  },
  {
    names: /^LuauRegexCharacterClass$/,
    reason: "a regular expression's character class, which holds the expression's text, not Luau tokens",
  },
];

export function exemption(name: string): string | undefined {
  return EXEMPT.find((entry) => entry.names.test(name))?.reason;
}

export function closerBounded(
  index: GrammarIndex,
  { sites, includes }: RuleReading,
): { why: string; closer?: string; regex: RegExp } | undefined {
  if (!sites.begin || !sites.end) return undefined;
  const regex = compile(index, sites.end.source);
  if (!regex) return undefined;
  const consumed = CLOSERS.find((token) => consumes(regex, token));
  const closer = consumed !== undefined && !ORDINARY.some((token) => consumes(regex, token)) ? consumed : undefined;
  if (includes.includes(BLOCK_BODY)) return { why: `it holds \`#${BLOCK_BODY}\``, closer, regex };
  if (closer !== undefined) return { why: `its \`end:\` consumes \`${closer}\``, closer, regex };
  return undefined;
}

function compile(index: GrammarIndex, end: string): RegExp | null {
  try {
    return compiled(index, end);
  } catch {
    return null;
  }
}

function matchLength(regex: RegExp, text: string, at: number): number {
  regex.lastIndex = at;
  const match = regex.exec(text);
  return match ? match[0].length : -1;
}

function consumes(regex: RegExp, token: string): boolean {
  return PREFIXES.some((prefix) => {
    const text = `${prefix}${token} x\n`;
    const at = prefix.length;
    const from = prefix.endsWith(" ") || prefix.endsWith("\t") ? at - 1 : at;
    for (let i = from; i <= at; i++) {
      if (matchLength(regex, text, i) >= at - i + token.length) return true;
    }
    return false;
  });
}

function consumesAnything(regex: RegExp): boolean {
  for (const token of [...CLOSERS, ...ORDINARY, ""]) {
    for (const prefix of PREFIXES) {
      const text = `${prefix}${token} x\n`;
      for (let i = 0; i <= prefix.length; i++) if (matchLength(regex, text, i) > 0) return true;
    }
  }
  return false;
}

function includesUnreadToken(index: GrammarIndex, { includes }: RuleReading, seen = new Set<string>()): boolean {
  for (const name of includes) {
    if (name === UNREAD_TOKEN) return true;
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const reading = namedReading(index, name);
    if (reading && isSwitch(reading) && includesUnreadToken(index, reading, seen)) return true;
  }
  return false;
}

const { rule, find } = defineBaselinedRule(
  {
    type: "problem",
    docs: {
      description:
        "Require `#LuauUnreadToken` last in every closer-bounded Luau rule, and refuse it in a zero-width-end or `applyEndPatternLast` rule.",
    },
    messages: {
      missing: `{{name}} is closer-bounded ({{why}}), so its \`patterns:\` must end with \`{ include: "#${UNREAD_TOKEN}" }\`, or a token none of them reads closes it before its closer. See GRAMMAR.md §3.2, §17.2.${BASELINE_NOTE}`,
      zeroWidth: `{{name}}'s \`end:\` consumes nothing, so it ends where its content stops matching; \`#${UNREAD_TOKEN}\` would take the construct after it. See GRAMMAR.md §3.2, §17.2.${BASELINE_NOTE}`,
      endLast: `{{name}} has \`applyEndPatternLast\`, so \`#${UNREAD_TOKEN}\` would take its closer before the end could match. See GRAMMAR.md §3.2, §17.2.${BASELINE_NOTE}`,
    },
  },
  (context) => {
    const index = getGrammarIndex(context);
    const findings: Finding[] = [];
    for (const reading of ruleReadings(index)) {
      const { owner, name, mapping, sites, includes, isEndLast } = reading;
      if (owner.kind !== "rule" || !owner.name.startsWith("Luau")) continue;
      const included = includesUnreadToken(index, reading);
      if (isEndLast) {
        const { loc } = (findPair(mapping, "applyEndPatternLast") ?? owner.pair)!;
        if (included) findings.push({ owner: owner.id, loc, messageId: "endLast", data: { name } });
        continue;
      }
      if (!sites.begin || !sites.end) continue;
      const regex = compile(index, sites.end.source);
      if (!regex) continue;
      const { loc } = sites.end.scalar;
      const bounded = closerBounded(index, reading);
      if (bounded !== undefined) {
        if (exemption(owner.name) !== undefined || includes[includes.length - 1] === UNREAD_TOKEN) continue;
        findings.push({ owner: owner.id, loc, messageId: "missing", data: { name, why: bounded.why } });
      } else if (included && !consumesAnything(regex)) {
        findings.push({ owner: owner.id, loc, messageId: "zeroWidth", data: { name } });
      }
    }
    return findings;
  },
);

export { find };
export default rule;
