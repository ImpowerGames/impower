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
  typecheck: 1947,
  lint: 89,
  autocomplete: 77,
  "line-start": 50,
  "statement-line": 9,
};

export type CorpusCheck = "incomplete" | "extent" | "syntax";

export interface KnownCorpusFailure {
  input: string;
  check: CorpusCheck;
  issue?: number;
  divergence?: string;
  reason: string;
}

export const KNOWN_CORPUS_FAILURES: KnownCorpusFailure[] = [
  {
    input: "typecheck/TypeInfer.refinements.test.cpp/refinements_table_intersection_limits",
    check: "extent",
    issue: 3944,
    reason: "a `for` loop with no `do` leaves its `end` to the enclosing function, which closes one `end` early",
  },
  {
    input: "typecheck/TypeInfer.generics.test.cpp/follow_bound_type_packs_in_generic_type_visitor",
    check: "incomplete",
    issue: 3945,
    reason: "the `...` in `x.n0<A...>(l0)` is left unread",
  },
  {
    input: "typecheck/TypeInfer.operators.test.cpp/negated_integer_literal_is_a_constant",
    check: "syntax",
    divergence: "Luau's native 64-bit integers are unsupported",
    reason: "Sparkdown rejects the 64-bit integer literal `4194626i`",
  },
  {
    input: "typecheck/TypeInfer.operators.test.cpp/negating_a_non_literal_integer_is_an_error",
    check: "syntax",
    divergence: "Luau's native 64-bit integers are unsupported",
    reason: "Sparkdown rejects the 64-bit integer literal `5i`",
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
