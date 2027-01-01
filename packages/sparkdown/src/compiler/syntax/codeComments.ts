const COMMENT_SIGNS = ["//", "/*", "--"] as const;
const SLASH_BLOCK_OPENER = "/*";
const SLASH_BLOCK_CLOSER = "*/";
const HOT_COMMENT = /^(?:\/\/|--)!/;
const BLOCK_OPENER = /\/\*|--\[(=*)\[/y;
const ANY_BLOCK_OPENER = /\/\*|--\[=*\[/g;

const LITERAL = /"(?:\\[^]|[^"\\])*"?|'(?:\\[^]|[^'\\])*'?|\[(=*)\[[^]*?(?:\]\1\]|$)|@\/(?:\\.|[^/\\\r\n])+\//y;
const INTERPOLATED_TEXT = /(?:\\[^]|[^`{\\])*([`{])?/y;

const FRONT_MATTER_DASHES = "--";
const TRAILING_FRONT_MATTER_DASHES = new RegExp(String.raw`\s+${FRONT_MATTER_DASHES}.*$`);
const FRONT_MATTER_PIECE = /\\.|(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)|\/\*.*?\*\/|\/[/*]/g;
const CLOSED_FRONT_MATTER_COMMENT = /(?<kept>\\.|(?<!`)(`+)(?!`).*?(?<!`)\2(?!`))|[ \t]*\/\*.*?\*\//g;

export interface CodeComment {
  from: number;
  to: number;
  isBlock: boolean;
  isClosed: boolean;
}

export interface BlockCommentOpener {
  to: number;
  closer: string;
}

export function startsComment(text: string, at = 0): boolean {
  return COMMENT_SIGNS.some((sign) => text.startsWith(sign, at));
}

export function blockCommentOpener(text: string, at = 0): BlockCommentOpener | undefined {
  BLOCK_OPENER.lastIndex = at;
  const opener = BLOCK_OPENER.exec(text);
  if (!opener) return undefined;
  return { to: at + opener[0].length, closer: opener[0] === SLASH_BLOCK_OPENER ? SLASH_BLOCK_CLOSER : `]${opener[1]}]` };
}

export function opensSlashBlockComment(text: string): boolean {
  return text.trimStart().startsWith(SLASH_BLOCK_OPENER);
}

export function commentAt(text: string, at = 0, limit = text.length): CodeComment | undefined {
  if (!startsComment(text, at) || at + COMMENT_SIGNS[0].length > limit) return undefined;
  const opener = blockCommentOpener(text, at);
  if (opener && opener.to <= limit) {
    const close = text.indexOf(opener.closer, opener.to);
    const end = close + opener.closer.length;
    const isClosed = close >= 0 && end <= limit;
    return { from: at, to: isClosed ? end : limit, isBlock: true, isClosed };
  }
  const lineEnd = text.indexOf("\n", at);
  return { from: at, to: lineEnd < 0 || lineEnd > limit ? limit : lineEnd, isBlock: false, isClosed: true };
}

export function* blockCommentsFromEachOpener(text: string): Generator<CodeComment> {
  for (const { index } of text.matchAll(ANY_BLOCK_OPENER)) yield commentAt(text, index)!;
}

export function withBlockCommentsBlank(text: string): string {
  let blanked = "";
  for (const { from, to, isClosed } of blockCommentsFromEachOpener(text)) {
    if (isClosed && from >= blanked.length) blanked += text.slice(blanked.length, from) + " ".repeat(to - from);
  }
  return blanked + text.slice(blanked.length);
}

export function hotCommentContent(text: string): string | undefined {
  const sign = HOT_COMMENT.exec(text)?.[0];
  return sign === undefined ? undefined : text.slice(sign.length);
}

export function isBlankOrComment(line: string): boolean {
  for (let at = 0; ; ) {
    while (at < line.length && /\s/.test(line[at]!)) at += 1;
    if (at >= line.length) return true;
    const comment = commentAt(line, at);
    if (!comment) return false;
    at = comment.to;
  }
}

function matchEnd(pattern: RegExp, text: string, at: number): number {
  pattern.lastIndex = at;
  return pattern.test(text) ? pattern.lastIndex : at;
}

export function textBeforeComment(line: string): string {
  const openBraces: number[] = [];
  const pastInterpolatedText = (from: number): number => {
    const end = matchEnd(INTERPOLATED_TEXT, line, from);
    if (line[end - 1] === "{" && end > from) openBraces.push(0);
    return end;
  };
  for (let at = 0; at < line.length; ) {
    if (startsComment(line, at)) return line.slice(0, at);
    const char = line[at]!;
    const depth = openBraces.length - 1;
    if (char === "`") at = pastInterpolatedText(at + 1);
    else if (char === "}" && openBraces[depth] === 0) {
      openBraces.pop();
      at = pastInterpolatedText(at + 1);
    } else {
      if (char === "{" && depth >= 0) openBraces[depth]! += 1;
      if (char === "}" && depth >= 0) openBraces[depth]! -= 1;
      const literalEnd = matchEnd(LITERAL, line, at);
      at = literalEnd > at ? literalEnd : at + 1;
    }
  }
  return line;
}

export function startsFrontMatterComment(text: string, at = 0): boolean {
  return startsComment(text, at);
}

function withoutFrontMatterSlashes(line: string): string {
  let text = line;
  for (const { 0: piece, index } of line.matchAll(FRONT_MATTER_PIECE)) {
    if (piece === "//" || piece === SLASH_BLOCK_OPENER) return text.slice(0, index).trimEnd();
    if (piece.startsWith(SLASH_BLOCK_OPENER)) text = text.slice(0, index) + " ".repeat(piece.length) + text.slice(index + piece.length);
  }
  return text === line ? line : text.trimEnd();
}

export function withoutFrontMatterComment(line: string): string {
  return withoutFrontMatterSlashes(line).replace(TRAILING_FRONT_MATTER_DASHES, "");
}

export function withoutClosedFrontMatterComments(text: string): string {
  return text.replace(CLOSED_FRONT_MATTER_COMMENT, "$<kept>").trim();
}

export function frontMatterValueText(text: string): string {
  const line = withoutFrontMatterSlashes(/^[^\r\n]*/.exec(text)![0]);
  const comment = line.indexOf(FRONT_MATTER_DASHES);
  return (comment < 0 ? line : line.slice(0, comment)).replace(/[ \t]+$/, "");
}
