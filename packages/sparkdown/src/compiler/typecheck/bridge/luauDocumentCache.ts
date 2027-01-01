import type { AstExpr, AstExprIndexName } from "../luau/Ast";
import { Location, type Position } from "../luau/Location";
import type { FunctionSignature } from "./functionSignatures";
import { LuauTokenizer } from "./LuauTokenizer";
import { appendAll, LineIndex } from "./luauLexUtils";
import { type DocumentEdit, type LuauAstUnit, type StoryArm, type Token, TYPE_KEYWORDS } from "./luauReadTypes";

const NO_LOCATION = new Location();
const RESUME_GAP = 64;
const LEX_LOOKAHEAD = 64;

export class AheadTokenizer extends LuauTokenizer {
  constructor(text: string, tokens: Token[]) {
    super(text, new LineIndex("", [0]));
    (this as { tokens: Token[] }).tokens = tokens;
    this.resume();
  }

  resume(): void {
    this.interpBraces = [...(this.tokens[this.tokens.length - 1]?.openInterpolations ?? [])];
  }

  override location(): Location {
    return NO_LOCATION;
  }

  override lexOne(i: number, to: number): number {
    const count = this.tokens.length;
    const end = super.lexOne(i, to);
    const last = this.tokens[this.tokens.length - 1];
    if (last && this.tokens.length > count && this.interpBraces.length > 0) last.openInterpolations = [...this.interpBraces];
    return end;
  }
}

interface LexedTail {
  readonly tokens: readonly Token[];
  readonly resumes: readonly number[];
  readonly at: number;
  readonly shift: number;
  next: number;
}

interface Ahead {
  readonly text: string;
  readonly tokenizer: AheadTokenizer;
  at: number;
  readonly resumes: number[];
  tail?: LexedTail;
}

const lexedEnd = (token: Token): number => token.malformedName?.to ?? token.to;

const endsLookBehind = ({ kind, text }: Token): boolean => kind === "keyword" && !TYPE_KEYWORDS.has(text);

const sameNumbers = (a: readonly number[] = [], b: readonly number[] = []): boolean =>
  a.length === b.length && a.every((value, i) => value === b[i]);

function shiftToken(token: Token, shift: number): Token {
  token.from += shift;
  token.to += shift;
  if (token.malformedName) token.malformedName.to += shift;
  return token;
}

function rejoinTail(ahead: Ahead): void {
  const { tail, tokenizer, resumes } = ahead;
  const token = tokenizer.tokens[tokenizer.tokens.length - 1];
  if (!tail || !token || !endsLookBehind(token)) return;
  const { tokens, shift } = tail;
  while (tail.next < tokens.length && tokens[tail.next]!.from + shift < token.from) tail.next++;
  const old = tokens[tail.next];
  if (!old) {
    ahead.tail = undefined;
    return;
  }
  if (old.from + shift !== token.from || old.to + shift !== token.to || old.kind !== token.kind) return;
  if (!sameNumbers(old.openInterpolations, token.openInterpolations)) return;
  old.unread = token.unread;
  tokenizer.tokens.pop();
  appendAll(tokenizer.tokens, tokens.slice(tail.next).map((kept) => shiftToken(kept, shift)));
  appendAll(resumes, tail.resumes.map((offset) => offset + shift).filter((offset) => offset > token.to));
  tokenizer.resume();
  ahead.at = tail.at + shift;
  ahead.tail = undefined;
}

function editedLineIndex(last: LineIndex, text: string, edit: DocumentEdit): LineIndex {
  const old = last.text;
  const prefix = edit.from;
  const suffix = edit.suffix;
  const oldEnd = old.length - suffix;
  const newEnd = text.length - suffix;
  const delta = text.length - old.length;
  const oldStarts = last.starts;
  const kept = last.lineAt(prefix) + 1;
  const starts = oldStarts.slice(0, kept);
  for (let i = text.indexOf("\n", prefix); i >= 0 && i < newEnd; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  let from = kept;
  while (from < oldStarts.length && oldStarts[from]! <= oldEnd) from++;
  for (let i = from; i < oldStarts.length; i++) starts.push(oldStarts[i]! + delta);
  return new LineIndex(text, starts);
}

function followEdit(
  read: string | undefined,
  edit: DocumentEdit | undefined,
  before: string,
  after: string,
  from: number,
  suffix: number,
): DocumentEdit | undefined {
  if (edit && edit.text === before) return { text: after, from: Math.min(edit.from, from), suffix: Math.min(edit.suffix, suffix) };
  if (read !== undefined && read === before) return { text: after, from, suffix };
  return undefined;
}

function editTo(edit: DocumentEdit | undefined, text: string): DocumentEdit | undefined {
  return edit && edit.text === text ? edit : undefined;
}

function countUpTo<T>(items: readonly T[], offset: (item: T) => number, limit: number): number {
  let count = 0;
  let hi = items.length;
  while (count < hi) {
    const mid = (count + hi) >> 1;
    if (offset(items[mid]!) <= limit) count = mid + 1;
    else hi = mid;
  }
  return count;
}

export function firstTokenFrom(tokens: readonly Token[], from: number): number {
  let lo = 0;
  let hi = tokens.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tokens[mid]!.from < from) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface KeptDefinition {
  types: readonly LuauAstUnit[];
  functions: LuauAstUnit[];
  line: number;
  from: number;
}

export interface KeptArm {
  arm: StoryArm;
  line: number;
  from: number;
}

export interface ShownParts {
  alternators: readonly Location[];
  ownUses: readonly Position[];
  assigned: readonly string[];
  writtenLater: ReadonlySet<string>;
}

export type DisplayedReading =
  | { expr: AstExpr; parts?: ShownParts; unfinished?: undefined }
  | { expr?: undefined; unfinished: AstExpr; members: readonly AstExprIndexName[] }
  | { expr?: undefined; unfinished?: undefined };

export class LuauDocumentCache {
  definitions: ReadonlyMap<string, KeptDefinition> = new Map();
  arms: ReadonlyMap<string, KeptArm> = new Map();
  displayed: ReadonlyMap<string, readonly DisplayedReading[]> = new Map();
  signatures: ReadonlyMap<string, readonly FunctionSignature[]> = new Map();
  private lastIndex: LineIndex | undefined;
  private indexEdit: DocumentEdit | undefined;
  private lastAhead: Ahead | undefined;
  private aheadEdit: DocumentEdit | undefined;

  noteEdit(before: string, after: string, from: number, toA: number, toB: number): void {
    const suffix = before.length - toA;
    const valid = from >= 0 && from <= toA && from <= toB && suffix >= 0 && suffix === after.length - toB;
    this.indexEdit = valid ? followEdit(this.lastIndex?.text, this.indexEdit, before, after, from, suffix) : undefined;
    this.aheadEdit = valid ? followEdit(this.lastAhead?.text, this.aheadEdit, before, after, from, suffix) : undefined;
  }

  lineIndex(text: string): LineIndex {
    const last = this.lastIndex;
    if (last?.text === text) {
      last.text = text;
      return last;
    }
    const edit = editTo(this.indexEdit, text);
    this.indexEdit = undefined;
    this.lastIndex = last && edit ? editedLineIndex(last, text, edit) : new LineIndex(text);
    return this.lastIndex;
  }

  private aheadOf(documentText: string): Ahead {
    const last = this.lastAhead;
    if (last?.text === documentText) return last;
    let kept: Token[] = [];
    let resumes: number[] = [];
    let tail: LexedTail | undefined;
    const edit = editTo(this.aheadEdit, documentText);
    this.aheadEdit = undefined;
    if (last && edit) {
      const limit = edit.from - LEX_LOOKAHEAD - 1;
      kept = last.tokenizer.tokens;
      resumes = last.resumes;
      const editEnd = last.text.length - edit.suffix;
      tail = {
        tokens: kept.slice(firstTokenFrom(kept, editEnd)),
        resumes: resumes.slice(countUpTo(resumes, (offset) => offset, editEnd)),
        at: last.at,
        shift: documentText.length - last.text.length,
        next: 0,
      };
      kept.length = countUpTo(kept, lexedEnd, limit);
      resumes.length = countUpTo(resumes, (offset) => offset, limit);
    }
    const lastKept = kept[kept.length - 1];
    const at = Math.max(lastKept ? lexedEnd(lastKept) : 0, resumes[resumes.length - 1] ?? 0);
    const ahead: Ahead = { text: documentText, tokenizer: new AheadTokenizer(documentText, kept), at, resumes, tail };
    this.lastAhead = ahead;
    return ahead;
  }

  lexAhead(documentText: string, target: number): Token[] {
    const ahead = this.aheadOf(documentText);
    const tokens = ahead.tokenizer.tokens;
    const resumes = ahead.resumes;
    const end = documentText.length;
    while (ahead.at < end) {
      const last = tokens[tokens.length - 1];
      if (last && last.from >= target) break;
      const count = tokens.length;
      ahead.at = ahead.tokenizer.lexOne(ahead.at, end);
      if (tokens.length === count && ahead.at < end && ahead.at - Math.max(last?.to ?? 0, resumes[resumes.length - 1] ?? 0) >= RESUME_GAP) {
        resumes.push(ahead.at);
      }
      if (ahead.tail && tokens.length > count) rejoinTail(ahead);
    }
    return tokens;
  }
}

export function lexAheadOnce(documentText: string, target: number, cache?: LuauDocumentCache): Token[] {
  if (cache) return cache.lexAhead(documentText, target);
  const tokenizer = new AheadTokenizer(documentText, []);
  const tokens = tokenizer.tokens;
  let at = 0;
  const end = documentText.length;
  while (at < end) {
    const last = tokens[tokens.length - 1];
    if (last && last.from >= target) break;
    at = tokenizer.lexOne(at, end);
  }
  return tokens;
}

export interface LexedAhead {
  readonly from: number;
  readonly to: number;
  readonly kind: Token["kind"];
  readonly open: string;
}

export function lexedAheadAt(from: number, documentText: string, cache?: LuauDocumentCache): LexedAhead | null {
  const tokens = lexAheadOnce(documentText, from, cache);
  const at = firstTokenFrom(tokens, from);
  const token = tokens[at];
  if (!token) return null;
  const open = JSON.stringify([tokens[at - 1]?.openInterpolations ?? [], token.openInterpolations ?? []]);
  return { from: token.from, to: token.to, kind: token.kind, open };
}

export function lineIndexFor(documentText: string, cache?: LuauDocumentCache): LineIndex {
  return cache ? cache.lineIndex(documentText) : new LineIndex(documentText);
}
