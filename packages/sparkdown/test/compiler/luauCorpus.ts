import { wrapConformanceSource } from "../luau-conformance/conformanceWrapper";
import type { PortedCase } from "../luau-conformance/typecheck/portedCases";
import { conformanceLuau, luauInputs } from "./luauFixtures";
import type { CapturedSnippet } from "./luauPortCapture";

export type CorpusSource = "conformance" | "typecheck" | "lint" | "autocomplete" | "line-start" | "statement-line";

export interface CorpusInput {
  name: string;
  source: CorpusSource;
  text: string;
  luau: string;
  functionStart: number;
  functionEnd: number;
  snippetStart: number;
  luauSnippetStart: number;
}

export const CORPUS_INVENTORY: Record<CorpusSource, number> = {
  conformance: 54,
  typecheck: 2445,
  lint: 89,
  autocomplete: 77,
  "line-start": 50,
  "statement-line": 9,
};

export type CorpusCheck = "incomplete" | "extent" | "syntax" | "statements" | "incremental";

export interface KnownCorpusFailure {
  input: string;
  check: CorpusCheck;
  issue?: number;
  divergence?: string;
  limit?: string;
  reason: string;
}

const INTEGER_DIVERGENCE = "docs/runtime/DIVERGENCES.md#luaus-native-64-bit-integers-are-unsupported";
const INTEGER_REASON = "Luau accepts the literals; Sparkdown deliberately rejects native 64-bit integers";
const CLASS_DIVERGENCE = "docs/runtime/DIVERGENCES.md#no-class-declarations";
const CLASS_REASON = "`class` opens no declaration, so the `:` before the table type of a `public` field is left unread";
const LOOP_HEADER_REASON = "a function value in a `for … in` header closes the loop at the function's `end`, since the loop's rule ends after any `end`";
const STRAY_BRACKET_REASON = "a story block's condition with a stray bracket in an open parenthesis compiles with no error";
const LOST_LOOP_REASON =
  "a story `while` condition with a stray bracket in an open parenthesis reports no syntax error and ends the loop there, so the loop's `end` closes the scene";
const UNREAD_CHARACTER_REASON = "a character Luau has no token for, after a returned name in a scene, gets no syntax error";

export const KNOWN_CORPUS_FAILURES: KnownCorpusFailure[] = [
  {
    input: "typecheck/TypeInfer.generics.test.cpp/follow_bound_type_packs_in_generic_type_visitor",
    check: "incomplete",
    issue: 3945,
    reason: "the `...` in `x.n0<A...>(l0)` is left unread",
  },
  { input: "conformance/native.luau", check: "statements", issue: 4036, reason: LOOP_HEADER_REASON },
  { input: "file/native.luau", check: "statements", issue: 4036, reason: LOOP_HEADER_REASON },
  { input: "typecheck/TypeInfer.functions.test.cpp/fuzz_must_follow_in_overload_resolution", check: "statements", issue: 4036, reason: LOOP_HEADER_REASON },
  { input: "typecheck/TypeInfer.classes.test.cpp/read_nested_field_of_uninitialized", check: "incomplete", divergence: CLASS_DIVERGENCE, reason: CLASS_REASON },
  { input: "typecheck/TypeInfer.classes.test.cpp/typeof_indexing_ice_in_class_prop_typeof", check: "incomplete", divergence: CLASS_DIVERGENCE, reason: CLASS_REASON },
  { input: "typecheck/TypeInfer.classes.test.cpp/variadic_constructor", check: "incomplete", divergence: CLASS_DIVERGENCE, reason: CLASS_REASON },
  { input: "typecheck/TypeInfer.classes.test.cpp/variadic_constructor_with_leading_positional_arguments", check: "incomplete", divergence: CLASS_DIVERGENCE, reason: CLASS_REASON },
  { input: "file/integers.luau", check: "syntax", divergence: INTEGER_DIVERGENCE, reason: INTEGER_REASON },
  { input: "file/integers_regspill.luau", check: "syntax", divergence: INTEGER_DIVERGENCE, reason: INTEGER_REASON },
  {
    input: "typecheck/TypeInfer.operators.test.cpp/negated_integer_literal_is_a_constant",
    check: "syntax",
    divergence: INTEGER_DIVERGENCE,
    reason: "Sparkdown rejects the 64-bit integer literal `4194626i`",
  },
  {
    input: "typecheck/TypeInfer.operators.test.cpp/negating_a_non_literal_integer_is_an_error",
    check: "syntax",
    divergence: INTEGER_DIVERGENCE,
    reason: "Sparkdown rejects the 64-bit integer literal `5i`",
  },
  {
    input: "sd/compiler/__snapshots__/grammar/luau-function/intersection-line.sd:41",
    check: "statements",
    issue: 1647,
    reason: "a statement written directly after the closing brace of a type on its line is read into the type",
  },
  { input: "sd/compiler/__snapshots__/grammar/boundary/stray-bracket-closers-1318.sd:6", check: "syntax", issue: 4123, reason: STRAY_BRACKET_REASON },
  { input: "sd/compiler/__snapshots__/grammar/boundary/stray-bracket-closers-1318.sd:11", check: "syntax", issue: 4123, reason: LOST_LOOP_REASON },
  { input: "sd/compiler/__snapshots__/grammar/boundary/stray-bracket-closers-1318.sd:14", check: "syntax", issue: 4123, reason: STRAY_BRACKET_REASON },
  { input: "sd/compiler/__snapshots__/grammar/flow/explicit-return-name-then-non-ascii-1528.sd:2", check: "syntax", issue: 1648, reason: UNREAD_CHARACTER_REASON },
  { input: "sd/compiler/__snapshots__/grammar/flow/explicit-return-name-then-non-ascii-1528.sd:5", check: "syntax", issue: 1648, reason: UNREAD_CHARACTER_REASON },
];

export interface UnrepresentedUnit {
  input: string;
  reason: string;
}

export interface UnrepresentedForm {
  form: RegExp;
  reason: string;
}

export const UNREPRESENTED_FORMS: UnrepresentedForm[] = [{ form: /^\s*external(?:[^\S\n]|--\[(=*)\[.*?\]\1\])+[A-Za-z_]\w*\s*\(/, reason: "`external` declares a function the game supplies, and Luau has no such statement" }];

const DIVERT_REASON = "a divert ends a story line of statements, and Luau has no such statement";

export const UNREPRESENTED_UNITS: UnrepresentedUnit[] = [
  {
    input: "sd/compiler/__snapshots__/grammar/display/story-line-look-alikes-1641.sd:31",
    reason: "the text after the loop's `until` condition is a line of story, which the unit's lines hold as written",
  },
  { input: "sd/compiler/__snapshots__/grammar/luau-reassignment/story-line-endings-1641.sd:5", reason: DIVERT_REASON },
  { input: "sd/compiler/__snapshots__/grammar/luau-reassignment/story-line-endings-1641.sd:6", reason: DIVERT_REASON },
  { input: "sd/compiler/__snapshots__/grammar/luau-reassignment/story-line-endings-1641.sd:7", reason: DIVERT_REASON },
  {
    input: "sd/compiler/__snapshots__/grammar/boundary/inline-content-after-end.sd:2",
    reason: "the text after the loop's `end` is a line of story, which the unit's lines hold as written",
  },
  {
    input: "sd/compiler/__snapshots__/grammar/names/at-behind-loop-end-2109.sd:23",
    reason: "an `&` line that is only `end` closes a loop opened on an earlier `&` line, so it is no statement on its own; Sparkdown reports the loop",
  },
  {
    input: "sd/compiler/__snapshots__/grammar/struct/override-replace-396.sd:79",
    reason: "a `replace` line in a scene opens a declaration at its `{`, so the call between the braces is a method with no body; Sparkdown reports the declaration as misplaced",
  },
];

const HEADER = "function run()";
const VARARG_HEADER = "function run(...)";

function placed(name: string, source: CorpusSource, snippet: string, header: string): CorpusInput {
  const text = wrapConformanceSource(snippet).replace(HEADER, header);
  const luau = conformanceLuau(snippet).replace(HEADER, header);
  const functionStart = text.indexOf(header);
  const snippetStart = text.indexOf(`${header}\n\n`) + header.length + 2;
  const luauSnippetStart = header.length + 1;
  if (text.slice(snippetStart, snippetStart + snippet.length) !== snippet || luau.slice(luauSnippetStart, luauSnippetStart + snippet.length) !== snippet) {
    throw new Error(`${name}: the wrapper no longer places the snippet where the corpus expects`);
  }
  const functionEnd = text.lastIndexOf("end") + "end".length;
  return { name, source, text, luau, functionStart, functionEnd, snippetStart, luauSnippetStart };
}

export function placeSnippet(name: string, source: CorpusSource, snippet: string): CorpusInput {
  return placed(name, source, snippet, VARARG_HEADER);
}

function namer(): (name: string) => string {
  const seen = new Map<string, number>();
  return (name) => {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} (${n})`;
  };
}

function conformanceInputs(): CorpusInput[] {
  return luauInputs()
    .filter((input) => input.name.startsWith("conformance/"))
    .map((input) => {
      const snippet = input.luau!.slice(HEADER.length + 1, -"\nend\n".length);
      const placedInput = placed(input.name, "conformance", snippet, HEADER);
      if (placedInput.text !== input.text || placedInput.luau !== input.luau) {
        throw new Error(`${input.name}: luauInputs no longer wraps a conformance file as the corpus does`);
      }
      return placedInput;
    });
}

export function typecheckInputs(ports: Map<string, PortedCase[]>): CorpusInput[] {
  const found: CorpusInput[] = [];
  for (const file of [...ports.keys()].sort()) {
    const name = namer();
    for (const c of ports.get(file)!) {
      const steps: { source?: string; moduleSources?: Record<string, string> }[] = c.checks ?? [c];
      const checks = steps.flatMap(({ source, moduleSources = {} }) => (source === undefined ? [] : [{ source, moduleSources }]));
      checks.forEach((check, i) => {
        const base = `typecheck/${file}/${c.name}${checks.length > 1 ? ` check ${i + 1}` : ""}`;
        found.push(placeSnippet(name(base), "typecheck", check.source));
        for (const [module, source] of Object.entries(check.moduleSources)) {
          found.push(placeSnippet(name(`${base} module ${module}`), "typecheck", source));
        }
      });
    }
  }
  return found;
}

const CURSOR = /@\d/g;
const STORE = /^store /gm;

export function portInputs(snippets: CapturedSnippet[]): CorpusInput[] {
  const found: CorpusInput[] = [];
  const seen = new Set<string>();
  const names = new Map<string, (name: string) => string>();
  for (const snippet of snippets) {
    const plain = snippet.source === "autocomplete" ? snippet.text.replace(CURSOR, "") : snippet.text;
    const text = snippet.kind === "document" ? plain.replace(STORE, "local ") : plain;
    const key = `${snippet.source}/${snippet.file}/${snippet.scope}`;
    if (seen.has(`${key}\n${text}`)) continue;
    seen.add(`${key}\n${text}`);
    if (!names.has(snippet.file)) names.set(snippet.file, namer());
    found.push(placeSnippet(names.get(snippet.file)!(key), snippet.source, text));
  }
  return found;
}

const LINE_START_FORMS: [name: string, snippet: (indent: string) => string][] = [
  ...["+=", "-=", "*=", "/=", "//=", "%=", "^=", "..="].flatMap((operator): [string, (indent: string) => string][] => [
    [`${operator} after a name`, (at) => `local g = 7\ng\n${at}${operator} 2\nreturn g`],
    [`${operator} after a field`, (at) => `local t = { x = 7 }\nt.x\n${at}${operator} 2\nreturn t.x`],
  ]),
  ["an operator, its value and a second operator", (at) => `local g = 7\ng -- target\n\n${at}-=\n${at}2\n${at}- 3 g\n${at}+= 1\nreturn g`],
  ["an operator inside each kind of block", (at) => `local g = 7\nif g then g\n${at}+= 1 end\nfor i = 1, 2 do\n  g\n${at}-= i\nend\nrepeat\n  g\n${at}*= 2\nuntil g > 9\nlocal function h()\n  g\n${at}..= "a"\nend\nreturn h`],
  ["an operator after a target's own later line", (at) => `local t = { x = 7 }\nt\n${at}.x\n${at}+= 2\nt\n${at}["x"] -= 1\nreturn t.x`],
  ["an annotation's colon before a function", (at) => `local g\n${at}: any = function() return 5 end\nreturn g()`],
  ["an annotation's colon with its value on the next line", (at) => `local g\n${at}: number\n${at}| string\n${at}= 5\nreturn g`],
  ["an annotation's colon for each name", (at) => `local a\n${at}: number, b\n${at}: { x: number } = 1, { x = 2 }\nreturn a + b.x`],
  ["an annotation's colon with no value", (at) => `local g\n${at}: number?\ng = 5\nreturn g`],
  ["an annotation's colon in a parameter list", (at) => `local function h(a\n${at}: number, b\n${at}: number) return a + b end\nreturn h(2, 3)`],
  ["an annotation's colon in a loop header", (at) => `for k\n${at}: number, v\n${at}: number in ipairs({ 1 }) do print(k, v) end`],
];

export function lineStartInputs(): CorpusInput[] {
  return LINE_START_FORMS.flatMap(([name, snippet]) => [
    placeSnippet(`line-start/${name}, in column 0`, "line-start", snippet("")),
    placeSnippet(`line-start/${name}, indented`, "line-start", snippet("  ")),
  ]);
}

const STATEMENT_LINES = [
  "local n = 5; local q = 1; return n + q",
  "local n = 5 local q = 1; n = 2; q += n return q",
  "local n = 5 print(n); n = 2 print(n)",
  "local n = 5 --[[c]] n = 2 --[[d]] print(n);",
  "a:b()[1], c = 1, 2",
  "a:b()[1] = 1",
  "a : b(g(1), ')')().c = 1; a.b:c().d += 2",
  "c, a:b().d = 1, 2",
  "local n = 5; if n then n = 1; print(n) end; repeat n += 1; print(n) until n > 5; n = 0",
];

export function statementLineInputs(): CorpusInput[] {
  return STATEMENT_LINES.map((line) => placeSnippet(`statement-line/${line}`, "statement-line", line));
}

export function corpusInputs(ports: Map<string, PortedCase[]>, snippets: CapturedSnippet[]): CorpusInput[] {
  return [...conformanceInputs(), ...typecheckInputs(ports), ...portInputs(snippets), ...lineStartInputs(), ...statementLineInputs()];
}
