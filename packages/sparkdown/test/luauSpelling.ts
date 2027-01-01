export type Signs = "divisions" | "all";

export type ColumnUnit = "character" | "byte";

interface Move {
  readonly line: number;
  readonly to: Readonly<Record<ColumnUnit, number>>;
  readonly from: Readonly<Record<ColumnUnit, number>>;
}

export interface Respelling {
  readonly text: string;
  readonly moves: readonly Move[];
}

type Comment = { readonly kind: "line" } | { readonly kind: "block"; readonly open: string; readonly close: string };

interface Spelling {
  readonly divide: string;
  readonly written: string;
  readonly comment: (rest: string) => Comment | null;
  readonly line: string;
  readonly open: string;
  readonly close: string;
  readonly joins: string;
  readonly lineText: (text: string) => string;
  readonly blockText: (text: string) => string;
}

const LONG_OPENER = /^\[(=*)\[/;

const luauComment = (rest: string): Comment | null => {
  if (!rest.startsWith("--")) return null;
  const long = LONG_OPENER.exec(rest.slice(2));
  return long ? { kind: "block", open: `--${long[0]}`, close: `]${long[1]}]` } : { kind: "line" };
};

const slashComment = (rest: string): Comment | null => {
  if (rest.startsWith("//")) return { kind: "line" };
  return rest.startsWith("/*") ? { kind: "block", open: "/*", close: "*/" } : null;
};

const SPARKDOWN: Spelling = {
  divide: "//",
  written: "\\",
  comment: luauComment,
  line: "//",
  open: "/*",
  close: "*/",
  joins: "/",
  lineText: (text) => text.replace(/^-/, "/"),
  blockText: (text) => text.replaceAll("*/", "* "),
};

const LUAU: Spelling = {
  divide: "\\",
  written: "//",
  comment: slashComment,
  line: "--",
  open: "--[[",
  close: "]]",
  joins: "-",
  lineText: (text) => (LONG_OPENER.test(text) ? ` ${text.slice(1)}` : text.replace(/^\//, "-")),
  blockText: (text) => text.replace(/\](?=\]|$)/g, " "),
};

const BYTES = new TextEncoder();

const lineEnd = (text: string, from: number): number => {
  const end = text.indexOf("\n", from);
  return end < 0 ? text.length : end;
};

class Respeller {
  private out = "";
  private at = 0;
  private joinable = "";
  private readonly moves: Move[] = [];

  private readonly source: string;
  private readonly spelling: Spelling;
  private readonly signs: Signs;

  constructor(source: string, spelling: Spelling, signs: Signs) {
    this.source = source;
    this.spelling = spelling;
    this.signs = signs;
  }

  respell(): Respelling {
    while (this.at < this.source.length) this.code();
    return { text: this.out, moves: this.moves };
  }

  private code(): void {
    let braces = 0;
    while (this.at < this.source.length) {
      const rest = this.source.slice(this.at, this.at + 2);
      const char = rest[0]!;
      if (char === '"' || char === "'") this.quoted(char);
      else if (char === "`") this.interpolated();
      else if (char === "[" && this.longString()) continue;
      else if (this.comment(rest)) continue;
      else if (rest.startsWith(this.spelling.divide)) this.division();
      else {
        this.copy(1);
        this.joinable = char;
        if (char === "{") braces += 1;
        else if (char === "}" && --braces < 0) return;
      }
    }
  }

  private copy(length: number): void {
    this.out += this.source.slice(this.at, this.at + length);
    this.at += length;
    this.joinable = "";
  }

  private place(written: string, length: number): void {
    const freed = length - written.length;
    this.out += written + " ".repeat(Math.max(0, freed));
    this.at += length;
    this.joinable = "";
    for (let owed = -freed; owed > 0 && this.source[this.at] === " "; owed -= 1) this.at += 1;
    if (freed < 0) this.keepPlace();
  }

  private keepPlace(): void {
    const move = { line: this.out.split("\n").length - 1, to: this.columnsIn(this.out, this.out.length), from: this.columnsIn(this.source, this.at) };
    const last = this.moves.findLast(({ line }) => line === move.line);
    const shift = last ? last.to.character - last.from.character : 0;
    if (move.to.character - move.from.character !== shift) this.moves.push(move);
  }

  private columnsIn(text: string, at: number): Record<ColumnUnit, number> {
    const line = text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
    return { character: line.length, byte: BYTES.encode(line).length };
  }

  private quoted(quote: string): void {
    let end = this.at + 1;
    while (end < this.source.length && this.source[end] !== quote && this.source[end] !== "\n") end = this.pastCharacter(end);
    this.copy((this.source[end] === quote ? end + 1 : end) - this.at);
  }

  private pastCharacter(at: number): number {
    if (this.source[at] !== "\\") return at + 1;
    if (this.source.startsWith("\r\n", at + 1)) return at + 3;
    if (this.source[at + 1] !== "z") return Math.min(at + 2, this.source.length);
    let end = at + 2;
    while (/\s/.test(this.source[end] ?? "")) end += 1;
    return end;
  }

  private interpolated(): void {
    this.copy(1);
    while (this.at < this.source.length) {
      const char = this.source[this.at]!;
      if (char === "\n") return;
      if (this.source.startsWith("\\u{", this.at)) this.copy(3);
      else if (char === "{") {
        this.copy(1);
        this.code();
      } else {
        this.copy(this.pastCharacter(this.at) - this.at);
        if (char === "`") return;
      }
    }
  }

  private longString(): boolean {
    const opener = LONG_OPENER.exec(this.source.slice(this.at, lineEnd(this.source, this.at)));
    if (!opener) return false;
    const close = `]${opener[1]}]`;
    const end = this.source.indexOf(close, this.at + opener[0].length);
    this.copy((end < 0 ? this.source.length : end + close.length) - this.at);
    return true;
  }

  private comment(next: string): boolean {
    if (!/^(?:--|\/[/*])$/.test(next)) return false;
    const rest = this.source.slice(this.at, lineEnd(this.source, this.at));
    const comment = this.signs === "all" ? this.spelling.comment(rest) : null;
    const held = comment ?? luauComment(rest);
    if (!held) return false;
    const end = held.kind === "line" ? this.at + rest.length : this.source.indexOf(held.close, this.at + held.open.length);
    if (!comment) this.copy((end < 0 ? this.source.length : end + (held.kind === "line" ? 0 : held.close.length)) - this.at);
    else this.signed(comment, end);
    return true;
  }

  private signed(comment: Comment, end: number): void {
    const { line, open, close, joins, lineText, blockText } = this.spelling;
    const gap = this.joinable === joins ? " " : "";
    const sign = comment.kind === "line" ? line : open;
    this.place(gap + sign, comment.kind === "line" ? line.length : comment.open.length);
    const textEnd = end < 0 ? this.source.length : end;
    const text = this.source.slice(this.at, textEnd);
    this.out += comment.kind === "line" ? lineText(text) : blockText(text);
    this.at = Math.max(this.at, textEnd);
    if (comment.kind === "block" && end >= 0) this.place(close, comment.close.length);
  }

  private division(): void {
    const { divide, written } = this.spelling;
    const compound = this.source[this.at + divide.length] === "=" ? "=" : "";
    const length = divide.length + compound.length;
    const joinsEquals = !compound && written.length > divide.length && this.source.startsWith(" =", this.at + length);
    if (!joinsEquals) return this.place(written + compound, length);
    this.out += written;
    this.at += length;
    this.joinable = "";
    this.keepPlace();
  }
}

export const toSparkdown = (luau: string, signs: Signs): Respelling => new Respeller(luau, SPARKDOWN, signs).respell();

export const toLuau = (sparkdown: string, signs: Signs): Respelling => new Respeller(sparkdown, LUAU, signs).respell();

export const columnBefore = ({ moves }: Respelling, line: number, column: number, unit: ColumnUnit = "character"): number => {
  const onLine = moves.filter((move) => move.line === line);
  const last = onLine.findLast(({ to }) => to[unit] <= column);
  const next = onLine.find(({ to }) => to[unit] > column);
  const before = last ? last.from[unit] + column - last.to[unit] : column;
  return next ? Math.min(before, next.from[unit]) : before;
};
