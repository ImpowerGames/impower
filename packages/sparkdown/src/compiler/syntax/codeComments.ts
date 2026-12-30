const COMMENT_SIGN = "--";
const HOT_COMMENT_SIGN = "--!";
const BLOCK_OPENER = /--\[(=*)\[/y;
const ANY_BLOCK_OPENER = /--\[=*\[/g;

const STRING = /"(?:\\[^]|[^"\\])*"?|'(?:\\[^]|[^'\\])*'?|\[(=*)\[[^]*?(?:\]\1\]|$)/y;
const INTERPOLATED_TEXT = /(?:\\[^]|[^`{\\])*([`{])?/y;

const FRONT_MATTER_COMMENT_SIGN = "--";
const TRAILING_FRONT_MATTER_COMMENT = new RegExp(String.raw`\s+${FRONT_MATTER_COMMENT_SIGN}.*$`);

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
  return text.startsWith(COMMENT_SIGN, at);
}

export function blockCommentOpener(text: string, at = 0): BlockCommentOpener | undefined {
  BLOCK_OPENER.lastIndex = at;
  const opener = BLOCK_OPENER.exec(text);
  return opener ? { to: at + opener[0].length, closer: `]${opener[1]}]` } : undefined;
}

export function commentAt(text: string, at = 0, limit = text.length): CodeComment | undefined {
  if (!startsComment(text, at) || at + COMMENT_SIGN.length > limit) return undefined;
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
  return text.startsWith(HOT_COMMENT_SIGN) ? text.slice(HOT_COMMENT_SIGN.length) : undefined;
}

export function isBlankOrComment(line: string): boolean {
  const first = line.search(/\S/);
  return first < 0 || startsComment(line, first);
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
      const stringEnd = matchEnd(STRING, line, at);
      at = stringEnd > at ? stringEnd : at + 1;
    }
  }
  return line;
}

export function startsFrontMatterComment(text: string, at = 0): boolean {
  return text.startsWith(FRONT_MATTER_COMMENT_SIGN, at);
}

export function withoutFrontMatterComment(line: string): string {
  return line.replace(TRAILING_FRONT_MATTER_COMMENT, "");
}

export function frontMatterValueText(text: string): string {
  const line = /^[^\r\n]*/.exec(text)![0];
  const comment = line.indexOf(FRONT_MATTER_COMMENT_SIGN);
  return (comment < 0 ? line : line.slice(0, comment)).replace(/[ \t]+$/, "");
}
