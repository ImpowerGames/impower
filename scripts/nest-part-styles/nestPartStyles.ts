import type ts from "typescript";
import { rewriteFences } from "../migrate-clear-prop/migrateClearProp";
import { jsonReadings, scriptReadings, type Reading } from "../move-redefinitions/readings";
import { readStyles, type Declared, type PartStyle } from "./partStyles";

export interface Left {
  line: number;
  name: string;
  why: string;
}

export interface NestResult {
  text: string;
  nested: number;
  left: Left[];
}

export interface NestOptions {
  builtinStyles: ReadonlySet<string>;
  intoBuiltin: boolean;
  owners?: Readonly<Record<string, string>>;
}

interface Source {
  text: string;
  at: readonly number[];
  source: string;
  quoted: boolean;
}

interface Splice {
  from: number;
  to: number;
  insert: string;
}

interface Moved {
  part: PartStyle;
  outer: boolean;
}

const SOME_STYLE = /\b(?:define|override|replace)\s+style\s*\./;
const INDENT = "  ";

const lineOf = (text: string, at: number): number => text.slice(0, at).split("\n").length;

const spaceBefore = (text: string, at: number): string => /[ \t]*$/.exec(text.slice(0, at))![0];

const openOf = (text: string, { from, to }: Declared): number => {
  const at = text.indexOf("{", from);
  return at < to ? at : -1;
};

const closeOf = (text: string, { from, to }: Declared): number => {
  const at = text.lastIndexOf("}", to - 1);
  return at > from ? at : -1;
};

const ownersOf = ({ name, holders }: PartStyle, { intoBuiltin, owners }: NestOptions, line: number) => {
  const given = owners?.[`${name}@${line}`] ?? owners?.[name];
  if (given) return given.split("+").map((owner) => ({ name: owner, written: true, outer: false }));
  const own = holders.filter(({ written }) => written);
  return own.length > 0 ? own : intoBuiltin ? holders.slice(0, 1) : [];
};

const endAt = ({ text, at, source }: Source, to: number): number => {
  const filled = to < text.length && source[at[to]!] === "}" && text[to] !== "}";
  if (!filled || to === 0) return at[to]!;
  return at[to - 1]! + (source.codePointAt(at[to - 1]!) === 92 ? 2 : 1);
};

function wholeLines(text: string, from: number, to: number): { from: number; to: number } {
  const start = from - spaceBefore(text, from).length;
  const rest = /^[ \t]*(?:\r?\n|$)/.exec(text.slice(to));
  if ((start > 0 && text[start - 1] !== "\n") || !rest) return { from, to };
  const end = to + rest[0].length;
  const blankAbove = start === 0 || /(?:^|\n)[ \t]*\r?\n$/.test(text.slice(0, start));
  return { from: start, to: blankAbove ? end + /^(?:[ \t]*\r?\n)?/.exec(text.slice(end))![0].length : end };
}

function nestIn(source: Source, options: NestOptions): { splices: Splice[]; nested: number; left: { at: number; name: string; why: string }[] } {
  const { text, at, quoted } = source;
  const left: { at: number; name: string; why: string }[] = [];
  const nothing = { splices: [], nested: 0, left };
  if (!SOME_STYLE.test(text)) return nothing;
  const newline = quoted ? "\\n" : "\n";
  const { parts, styles, parents } = readStyles(text);
  const moving = new Map<string, Moved[]>();
  const removed: PartStyle[] = [];
  for (const part of parts) {
    if (parents.includes(part.name)) continue;
    const owners = ownersOf(part, options, lineOf(source.source, at[part.from]!));
    const refuse = (why: string) => left.push({ at: part.from, name: part.name, why });
    if (part.parent) refuse(`starts from ${part.parent}`);
    else if (openOf(text, part) < 0 || closeOf(text, part) < 0) refuse("has no whole body");
    else if (parts.some((other) => other !== part && other.name === part.name)) refuse("is written twice");
    else if (owners.length === 0) refuse(part.holders.length > 0 ? `held by ${part.holders.map(({ name }) => name).join(", ")}` : "nothing holds it");
    else {
      removed.push(part);
      for (const { name, outer } of owners) moving.set(name, [...(moving.get(name) ?? []), { part, outer }]);
    }
  }
  if (removed.length === 0) return nothing;

  const raw = (from: number, to: number): string => source.source.slice(at[from]!, endAt(source, to));
  const shifted = (body: string, by: string): string =>
    quoted ? body.replaceAll(/\\n(?!\\n|$)/g, `\\n${by}`) : body.replaceAll(/\n(?=[^\r\n])/g, `\n${by}`);
  const ruleOf = ({ part, outer }: Moved, base: string): string => {
    const own = spaceBefore(text, part.from).length;
    const open = openOf(text, part);
    const close = closeOf(text, part);
    if (!outer) return `${base}(>> ${part.name}) ${shifted(raw(open, close + 1), base.slice(own))}`;
    const inner = text.slice(open + 1, close);
    const lead = inner.length - inner.trimStart().length;
    return base + shifted(raw(open + 1 + lead, open + 1 + inner.trimEnd().length), base.slice(own + INDENT.length));
  };

  const splices: Splice[] = [];
  const created = new Map<number, string[]>();
  for (const [owner, moved] of moving) {
    const style = styles.find(({ name }) => name === owner);
    if (style && closeOf(text, style) >= 0) {
      const own = spaceBefore(text, style.from);
      const open = openOf(text, style) + 1;
      const close = closeOf(text, style);
      const rules = moved.map((entry) => ruleOf(entry, own + INDENT)).join(newline);
      const line = close - spaceBefore(text, close).length;
      if (text[line - 1] === "\n") {
        splices.push({ from: line, to: line, insert: rules + newline });
        continue;
      }
      const inside = text.slice(open, close);
      const lead = inside.length - inside.trimStart().length;
      const tail = inside.trim() ? close - (inside.length - inside.trimEnd().length) : open;
      if (inside.trim()) splices.push({ from: open, to: open + lead, insert: newline + own + INDENT });
      splices.push({ from: tail, to: close, insert: newline + rules + newline + own });
      continue;
    }
    const first = moved[0]!.part;
    const own = spaceBefore(text, first.from);
    const mode = options.builtinStyles.has(owner) ? "override" : "define";
    const oneLine = moved.length === 1 && !moved[0]!.outer && !text.slice(first.from, first.to).trimEnd().includes("\n");
    const inner = moved.map((entry) => ruleOf(entry, own + INDENT)).join(newline);
    const block = oneLine
      ? `${mode} style.${owner} { ${inner.trimStart()} }`
      : `${mode} style.${owner} {${newline}${inner}${newline}${own}}`;
    created.set(first.from, [...(created.get(first.from) ?? []), block]);
  }
  for (const part of removed) {
    const blocks = created.get(part.from);
    const to = closeOf(text, part) + 1;
    if (blocks) splices.push({ from: part.from, to, insert: blocks.join(newline + newline + spaceBefore(text, part.from)) });
    else splices.push({ ...wholeLines(text, part.from, to), insert: "" });
  }
  return { splices, nested: removed.length, left };
}

function applied(source: string, places: readonly { source: Source; splices: readonly Splice[] }[]): string {
  const edits = places
    .flatMap(({ source, splices }) => splices.map(({ from, to, insert }) => ({ from: source.at[from]!, to: Math.max(source.at[from]!, endAt(source, to)), insert })))
    .sort((a, b) => a.from - b.from || a.to - b.to);
  let result = "";
  let done = 0;
  for (const { from, to, insert } of edits) {
    if (from < done) throw new Error(`two changes meet at line ${lineOf(source, from)}`);
    result += source.slice(done, from) + insert;
    done = to;
  }
  return result + source.slice(done);
}

export function nestSparkdown(text: string, options: NestOptions): NestResult {
  const source: Source = { text, at: [...Array(text.length + 1).keys()], source: text, quoted: false };
  const { splices, nested, left } = nestIn(source, options);
  return {
    text: applied(text, [{ source, splices }]),
    nested,
    left: left.map(({ at, name, why }) => ({ line: lineOf(text, at), name, why })),
  };
}

export function nestMarkdown(text: string, options: NestOptions): NestResult {
  let nested = 0;
  const left: Left[] = [];
  const blocks: { at: number; count: number; text: string }[] = [];
  rewriteFences(text, (block, line) => {
    const result = nestSparkdown(block, options);
    nested += result.nested;
    left.push(...result.left.map((entry) => ({ ...entry, line: line + entry.line })));
    if (result.nested > 0) blocks.push({ at: line, count: block.split("\n").length, text: result.text });
    return block;
  });
  const lines = text.split("\n");
  for (const { at, count, text: block } of blocks.reverse()) {
    const indent = /^[ \t]*/.exec(lines[at - 1]!)![0];
    lines.splice(at, count, ...block.split("\n").map((line) => (line.trim() ? indent + line : line)));
  }
  return { text: lines.join("\n"), nested, left };
}

function nestReadings(source: string, literals: readonly (readonly Reading[])[], options: NestOptions): NestResult {
  const places: { source: Source; splices: readonly Splice[] }[] = [];
  const left: Left[] = [];
  let nested = 0;
  for (const readings of literals) {
    const reading = readings[0]!;
    if (!SOME_STYLE.test(reading.text)) continue;
    const quote = readings.length > 1 ? "`" : source[reading.at[0]! - 1]!;
    let end = reading.at.at(-1)! + 1;
    while (end < source.length && source[end] !== quote) end += 1;
    const place: Source = { text: reading.text, at: [...reading.at, end], source, quoted: quote !== "`" };
    const result = nestIn(place, options);
    nested += result.nested;
    places.push({ source: place, splices: result.splices });
    left.push(...result.left.map(({ at, name, why }) => ({ line: lineOf(source, reading.at[at]!), name, why })));
  }
  return { text: applied(source, places), nested, left };
}

export const nestScript = (source: string, typescript: typeof ts, options: NestOptions, fileName = "file.ts"): NestResult =>
  nestReadings(source, scriptReadings(source, typescript, fileName), options);

export const nestJsonLines = (source: string, options: NestOptions): NestResult => nestReadings(source, jsonReadings(source), options);
