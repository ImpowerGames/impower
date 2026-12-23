import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SyntaxNode, Tree } from "@lezer/common";
import { asLuau, beforeOperand, closersOf, isBody, isLeftOpen, luauErrors, luauText, type Closer, type LuauError, type UnitKind } from "./luauBrokenUnitOracle";
import { lineOf, luauCode, luauTokens, RESERVED_WORDS, type LuauToken } from "./luauBrokenUnitTokens";
import type { CorpusInput } from "./luauCorpus";
import { UNSUPPORTED_INTEGER_INPUTS } from "./luauFixtures";

const GRAMMAR_ROOT = join(dirname(fileURLToPath(import.meta.url)), "__snapshots__", "grammar");

export interface BaseUnit {
  name: string;
  text: string;
  from: number;
  to: number;
  kind: UnitKind;
}

export interface Unrepresented {
  name: string;
  reason: string;
}

export interface UnitCollection {
  units: BaseUnit[];
  unrepresented: Unrepresented[];
}

const STORY_STATEMENTS = /^LuauSparkdown(?:VariableDefinition|Reassignment|ExplicitStatement)$|^LuauDataTypeDeclaration$/;
const STORY_BLOCKS = /^LuauSparkdown(?:IfBlock|WhileLoop|ForLoop|DoBlock)$/;

function kindOf(node: SyntaxNode): UnitKind | undefined {
  if (node.name === "LuauFunctionDefinition") return "function";
  if (node.name === "LuauMethodDefinition") return "method";
  if (STORY_STATEMENTS.test(node.name)) return "statement";
  return STORY_BLOCKS.test(node.name) ? "block" : undefined;
}

function writtenSpan(text: string, node: SyntaxNode): { from: number; to: number } {
  const written = text.slice(node.from, node.to);
  return { from: node.from + written.length - written.trimStart().length, to: node.from + written.trimEnd().length };
}

const NOT_ACCEPTED = "Luau does not accept it whole";

function unitsOf(name: string, text: string, tree: Tree): UnitCollection {
  const found: UnitCollection = { units: [], unrepresented: [] };
  const counts = new Map<UnitKind, number>();
  const add = (node: SyntaxNode, kind: UnitKind): void => {
    const n = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, n);
    const unit: BaseUnit = { name: `${name} ${kind} ${n}`, text, ...writtenSpan(text, node), kind };
    const besideIt = text.slice(lineOf(text, unit.from).start, unit.from) + text.slice(unit.to, lineOf(text, unit.to).end);
    const [error] = luauErrors(luauText(text, unit.from, unit.to, kind), unit.from, kind);
    if (!isBody(kind) && besideIt.trim() !== "") found.unrepresented.push({ name: unit.name, reason: "shares its line with other text" });
    else if (error) found.unrepresented.push({ name: unit.name, reason: `${NOT_ACCEPTED}: ${error.message}` });
    else found.units.push(unit);
  };
  const addMethods = (node: SyntaxNode): void => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (kindOf(child) === "method") add(child, "method");
      else addMethods(child);
    }
  };
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    const kind = kindOf(node);
    if (kind) add(node, kind);
    else if (node.name.startsWith("Luau") && node.name !== "LuauEndKeyword") {
      if (node.name === "LuauDefine") addMethods(node);
      found.unrepresented.push({ name: `${name} ${node.name} at ${node.from}`, reason: "a Sparkdown construct with no Luau form" });
    }
  }
  return found;
}

const joined = (collections: UnitCollection[]): UnitCollection => ({
  units: collections.flatMap(({ units }) => units),
  unrepresented: collections.flatMap(({ unrepresented }) => unrepresented),
});

export function fixtureUnits(parse: (text: string) => Tree): UnitCollection {
  const categories = readdirSync(GRAMMAR_ROOT).filter((entry) => statSync(join(GRAMMAR_ROOT, entry)).isDirectory()).sort();
  return joined(
    categories.flatMap((category) => {
      const files = readdirSync(join(GRAMMAR_ROOT, category)).filter((file) => file.endsWith(".sd")).sort();
      return files.map((file) => {
        const text = readFileSync(join(GRAMMAR_ROOT, category, file), "utf8").replace(/\r\n/g, "\n");
        return unitsOf(`${category}/${file}`, text, parse(text));
      });
    }),
  );
}

const LONGEST_SNIPPET = 60_000;
const divergences = new Map(UNSUPPORTED_INTEGER_INPUTS.map(({ fixture, limitation }) => [fixture, limitation!.documentation]));
const STORY_AFTER = "\nscene after\n  The story goes on.\n  local later = 1\nend\n";

export function snippetUnits(inputs: readonly CorpusInput[]): UnitCollection {
  return joined(
    inputs.map((input) => {
      const written = input.text.replace(/\r\n/g, "\n").trimEnd();
      const unit: BaseUnit = { name: input.name, text: `${written}\n${STORY_AFTER}`, from: input.functionStart, to: written.length, kind: "function" };
      const unusable = (reason: string): UnitCollection => ({ units: [], unrepresented: [{ name: unit.name, reason }] });
      if (divergences.has(input.name)) return unusable(`a documented divergence: ${divergences.get(input.name)}`);
      if (written.length > LONGEST_SNIPPET) return unusable(`longer than ${LONGEST_SNIPPET} characters, too long to compile four times`);
      const [error] = luauErrors(luauText(unit.text, unit.from, unit.to, unit.kind), unit.from, unit.kind);
      return error ? unusable(`${NOT_ACCEPTED}: ${error.message}`) : { units: [unit], unrepresented: [] };
    }),
  );
}

export type EditKind = "cut" | "delete" | "duplicate" | "reserve" | "replace";

export interface Edit {
  kind: EditKind;
  from: number;
  to: number;
  insert: string;
  where: string;
}

export interface EditedUnit {
  unit: BaseUnit;
  edit: Edit;
}

export const idOf = ({ unit, edit }: EditedUnit) => `${unit.name} | ${edit.kind} ${edit.where}${edit.kind === "reserve" ? ` ${edit.insert}` : ""}`;

export function editNamed(units: readonly BaseUnit[], id: string): EditedUnit | undefined {
  const unit = units.find(({ name }) => id.startsWith(`${name} | `));
  return unit && editsOf(unit).map((edit) => ({ unit, edit })).find((edited) => idOf(edited) === id);
}

const placeOf = (text: string, offset: number) => {
  const { line, start } = lineOf(text, offset);
  return `${line + 1}:${offset - start + 1}`;
};

const WRITTEN_FORMS: { name: string; body: string; from: string; to: string }[] = [
  { name: "a scene if header closed by a square bracket", body: "  if (a) then\n    x()\n  end", from: ")", to: " ]" },
  { name: "a scene if header with a stray square bracket", body: "  if a then\n    x()\n  end", from: "a", to: "a ]" },
  { name: "a scene while header closed by a brace", body: "  while (a) do\n    x()\n  end", from: ")", to: " }" },
  { name: "a scene assignment closed by a square bracket", body: "  x = (a)", from: ")", to: " ]" },
  { name: "a marked scene assignment closed by a square bracket", body: "  & x = (a)", from: ")", to: " ]" },
];

export function writtenForms(): EditedUnit[] {
  return WRITTEN_FORMS.map(({ name, body, from, to }) => {
    const text = `store a = true\nstore x = 1\nscene start\n${body}\n  The story goes on.\nend\n`;
    const start = text.indexOf(body);
    const at = text.indexOf(from, start);
    const unit: BaseUnit = { name, text, from: start + 2, to: start + body.length, kind: /^ *(?:if|while)/.test(body) ? "block" : "statement" };
    return { unit, edit: { kind: "replace", from: at, to: at + from.length, insert: to, where: placeOf(text, at) } };
  });
}

const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");
const draw = (text: string) => parseInt(hashOf(text).slice(0, 8), 16) / 0x100000000;

const headerEnd = (tokens: readonly LuauToken[]) => tokens.find((token) => token.text === "then" || token.text === "do")!.to;

export function editsOf(unit: BaseUnit): Edit[] {
  const { text, kind } = unit;
  const tokens = luauTokens(text, unit.from, unit.to).filter((token, i) => i > 0 || token.text !== "&");
  const from = kind === "method" ? tokens.find((token) => token.text === "(")!.to : unit.from;
  const to = kind === "block" ? headerEnd(tokens) : unit.to;
  const edits: Edit[] = [];
  let previous: LuauToken | undefined;
  for (const token of tokens) {
    if (token.to > to) break;
    const lineEnd = Math.min(lineOf(text, token.to).end, unit.to);
    if (token.to >= from && text.slice(token.to, lineEnd).trim() !== "") {
      edits.push({ kind: "cut", from: token.to, to: lineEnd, insert: "", where: placeOf(text, token.to) });
    }
    if (token.kind === "comment" || token.from < from) continue;
    const where = placeOf(text, token.from);
    const makesItLuau = token.from === unit.from;
    if (!makesItLuau) edits.push({ kind: "delete", from: token.from, to: token.to, insert: "", where });
    edits.push({ kind: "duplicate", from: token.to, to: token.to, insert: ` ${token.text}`, where });
    const isOperand = token.kind === "name" || token.kind === "number" || token.kind === "string" || /^(?:true|false|nil)$/.test(token.text);
    if (isOperand && beforeOperand(previous)) {
      const word = RESERVED_WORDS[Math.floor(draw(`${unit.name} ${where} word`) * RESERVED_WORDS.length)]!;
      edits.push({ kind: "reserve", from: token.from, to: token.to, insert: word, where });
    }
    previous = token;
  }
  return edits;
}

export interface Sample {
  edited: EditedUnit[];
  typingStates: number;
  mutations: number;
}

export function sample(units: readonly BaseUnit[], seed: string, mutationShare: (unit: BaseUnit) => number): Sample {
  const result: Sample = { edited: [], typingStates: 0, mutations: 0 };
  for (const unit of units) {
    const edits = editsOf(unit);
    const pick = (among: readonly Edit[]): EditedUnit[] => {
      const ranked = among.map((edit) => ({ edit, rank: hashOf(`${seed} ${unit.name} ${edit.kind} ${edit.where}`) }));
      return ranked.sort((a, b) => (a.rank < b.rank ? -1 : 1)).slice(0, 1).map(({ edit }) => ({ unit, edit }));
    };
    const cuts = edits.filter((edit) => edit.kind === "cut");
    const mutations = edits.filter((edit) => edit.kind !== "cut");
    result.typingStates += cuts.length;
    result.mutations += mutations.length;
    result.edited.push(...pick(cuts), ...(draw(`${seed} ${unit.name} mutate`) < mutationShare(unit) ? pick(mutations) : []));
  }
  return result;
}

export const STORY_AHEAD = "scene before\n  The story begins.\nend\n\n";

export interface BrokenUnit {
  id: string;
  kind: UnitKind;
  whole: { text: string; to: number };
  editedFrom: number;
  text: string;
  from: number;
  to: number;
  wholeTo: number;
  closers: Closer[];
  errors: LuauError[];
  first: LuauError[];
  leftOpen: boolean;
}

const OPENS = new Set(["(", "[", "{"]);
const CLOSES = new Set([")", "]", "}"]);

function runsOn(statement: string, takesBlocks: boolean): boolean {
  const tokens = luauTokens(statement);
  const last = tokens.at(-1);
  if (last?.to === statement.length && /^(?:--)?\[=*\[/.test(last.text) && !/\]=*\]$/.test(last.text)) return true;
  if (last?.kind === "string" && last.text.endsWith("\\")) return true;
  const depth = tokens.reduce((sum, { text }) => sum + (OPENS.has(text) ? 1 : CLOSES.has(text) ? -1 : 0), 0);
  return depth > 0 || luauCode(statement).at(-1)?.text === "," || (takesBlocks && isLeftOpen(statement));
}

function statementEnd(text: string, from: number, edited: number, to: number): number {
  const isMarked = text[from] === "&";
  for (let { end } = lineOf(text, Math.max(edited, from)); end < to; end = lineOf(text, end + 1).end) {
    if (!runsOn(asLuau(text.slice(from, end)), !isMarked)) return end;
  }
  return to;
}

function withoutStoryBody(luau: string, from: number, unit: BaseUnit): string {
  if (unit.kind !== "block") return luau;
  const header = unit.text.slice(unit.from, headerEnd(luauTokens(unit.text, unit.from, unit.to)));
  const lastLine = lineOf(luau, from).line + header.split("\n").length - 1;
  const tokens = luauTokens(luau, from);
  const opens = tokens.findLast((token) => (token.text === "then" || token.text === "do") && lineOf(luau, token.from).line <= lastLine);
  if (!opens) return luau.split("\n").slice(0, lastLine + 1).join("\n");
  const close = tokens.at(-1)!.from;
  return luau.slice(0, opens.to) + luau.slice(opens.to, close).replace(/[^\n]/g, " ") + luau.slice(close);
}

export function breakUnit({ unit, edit }: EditedUnit): BrokenUnit | undefined {
  const { kind } = unit;
  const ahead = STORY_AHEAD.length;
  const text = STORY_AHEAD + unit.text.slice(0, edit.from) + edit.insert + unit.text.slice(edit.to);
  const from = ahead + unit.from;
  const wholeTo = ahead + unit.to + edit.insert.length - (edit.to - edit.from);
  const to = kind === "statement" ? statementEnd(text, from, ahead + edit.from, wholeTo) : wholeTo;
  const luau = luauText(text, from, to, kind);
  const read = withoutStoryBody(luau, from, unit);
  const errors = luauErrors(read, from, kind);
  if (errors.length === 0) return undefined;
  const atLineBreak = luauErrors(`${read}\n`, from, kind);
  const leftOpen = text[from] !== "&" && isLeftOpen(luau);
  return {
    id: idOf({ unit, edit }),
    kind,
    whole: { text: STORY_AHEAD + unit.text, to: ahead + unit.to },
    editedFrom: ahead + edit.from,
    text: leftOpen ? `${text.slice(0, to)}\n` : text,
    from,
    to,
    wholeTo,
    closers: closersOf(luau, from, kind, lineOf(text, ahead + edit.from).start),
    errors: [...errors, ...atLineBreak],
    first: [errors[0]!, atLineBreak[0]!],
    leftOpen,
  };
}
