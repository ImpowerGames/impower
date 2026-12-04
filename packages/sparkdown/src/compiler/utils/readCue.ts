import {
  classBody,
  type CodeRange,
  ONIGURUMA_SPACE_RANGES,
  parseRanges,
} from "@impower/textmate-grammar-tree/src/grammar/utils/onigurumaRanges";

export interface CuePart {
  text: string;
  from: number;
  to: number;
}

export interface CueReading {
  directives?: CuePart;
  name: CuePart;
  as?: CuePart;
  speaker?: CuePart;
  parenthetical?: CuePart;
  variant?: CuePart;
}

const LINE_BREAKS = [0x0a, 0x0d];

const withoutLineBreaks = (ranges: CodeRange[]): CodeRange[] =>
  ranges.flatMap(([from, to]) => {
    const kept: CodeRange[] = [];
    let start = from;
    for (const code of LINE_BREAKS) {
      if (code < start || code > to) continue;
      if (code > start) kept.push([start, code - 1]);
      start = code + 1;
    }
    if (start <= to) kept.push([start, to]);
    return kept;
  });

const WS = `[${classBody(withoutLineBreaks(parseRanges(ONIGURUMA_SPACE_RANGES)))}]`;

const LUAU_NAME_END = "(?![a-zA-Z0-9_]|@[a-zA-Z0-9_])";

const LUAU_KEYWORD = `(?:and|break|do|else|elseif|end|false|for|function|if|in|local|nil|not|or|repeat|return|then|true|until|while)${LUAU_NAME_END}`;

const DEFINE_NAME = `(?!${LUAU_KEYWORD})[a-zA-Z_][a-zA-Z0-9_]*(?:@[a-zA-Z0-9_]+)*${LUAU_NAME_END}`;

const END_OF_CUE = `(?:$|${WS}*$|${WS}*[#]+(?=$|${WS})[^\\r\\n]*$)`;

const CUE_TAIL = `(${WS}*)(${WS}[(][^()\\r\\n]*?[)])?($|${WS}*)(${WS}\\[(?:[^\\[\\r\\n][^\\r\\n]*?)?\\])?`;

const NON_SPACE = `[^${classBody(parseRanges(ONIGURUMA_SPACE_RANGES))}]`;

const TAG_START = `[#]+(?=$|${WS})`;

const DIRECTIVE_WORD = `\\\\.|:(?!${WS}|$)|[#]+(?![#]|${WS}|$)`;

const BRACKET_TEXT = `(?:${DIRECTIVE_WORD}|[^\\[\\]:#\\\\\\r\\n]|\\[(?!\\[)|\\](?!\\]))`;

const BRACKET_TAG = `(?:${TAG_START}(?:\\\\.|[^\\[\\]\\\\\\r\\n]|\\[(?!\\[)|\\](?!\\]))*)`;

const PAREN_TEXT = `(?:${DIRECTIVE_WORD}|[^()#:\\\\\\r\\n]|[(](?![(])|[)](?![)]))`;

const PAREN_TAG = `(?:${TAG_START}(?:\\\\.|[^()\\\\\\r\\n]|[(](?![(])|[)](?![)]))*)`;

const DIRECTIVE = `(?:\\[\\[${BRACKET_TEXT}*${BRACKET_TAG}?\\]\\]|[(][(]${PAREN_TEXT}*${PAREN_TAG}?[)][)])`;

const DIRECTIVES = `(?:${DIRECTIVE}(?:${WS}*${DIRECTIVE})*)`;

const CUE = new RegExp(
  `^(${WS}*)(${DIRECTIVES}?)(${WS}*?)((?:${NON_SPACE}[^\\r\\n]*?)?)(?:(${WS}+)(as)(${WS}+)(${DEFINE_NAME}))?${CUE_TAIL}(${END_OF_CUE})$`,
  "u",
);

const ONLY_CUE_TAIL = new RegExp(`^${CUE_TAIL}${WS}*$`, "u");

const PARENTHETICAL = new RegExp(`^(${WS})([(]${WS}*[^()\\r\\n]*?${WS}*[)])`, "u");

const VARIANT = new RegExp(`^(${WS}\\[${WS}*)([^\\r\\n]*?)${WS}*\\]`, "u");

const SPEAKER_BEING_WRITTEN = new RegExp(
  `^([^\\r\\n]*[^\\s])${WS}+as${WS}+((?:[a-zA-Z_][a-zA-Z0-9_]*(?:@[a-zA-Z0-9_]*)*)?)$`,
  "u",
);

const SPEAKER_REST = /^[a-zA-Z0-9_@]*/;

const part = (text: string, from: number): CuePart => ({ text, from, to: from + text.length });

const VARIANT_SHORTHANDS: ReadonlyMap<string, string> = new Map([["<", "left"], [">", "right"]]);

const VARIANT_WORD = /^[\p{L}\p{N}_]+$/u;

export function cueVariant(written: string): string | undefined {
  const word = written.trim();
  return VARIANT_SHORTHANDS.get(word) ?? (VARIANT_WORD.test(word) ? word : undefined);
}

export function readSpeakerBeingWritten(
  before: string,
  after: string,
): { name: string; typed: string; rest: string; tail: string; endsCue: boolean } | undefined {
  const match = SPEAKER_BEING_WRITTEN.exec(before);
  if (!match) return undefined;
  const rest = SPEAKER_REST.exec(after)![0];
  const tail = after.slice(rest.length);
  return { name: match[1]!, typed: match[2]!, rest, tail, endsCue: ONLY_CUE_TAIL.test(tail) };
}

export function readCue(cue: string): CueReading {
  const match = CUE.exec(cue);
  if (!match) return { name: part(cue, 0) };
  const groups = match.slice(1).map((group) => group ?? "");
  const starts: number[] = [];
  let at = 0;
  for (const group of groups) {
    starts.push(at);
    at += group.length;
  }
  const reading: CueReading = groups[1]
    ? { directives: part(groups[1], starts[1]!), name: part(groups[3]!, starts[3]!) }
    : { name: part(groups[3]!, starts[3]!) };
  if (groups[7]) {
    reading.as = part(groups[5]!, starts[5]!);
    reading.speaker = part(groups[7], starts[7]!);
  }
  const parenthetical = PARENTHETICAL.exec(groups[9]!);
  if (parenthetical) {
    reading.parenthetical = part(parenthetical[2]!, starts[9]! + parenthetical[1]!.length);
  }
  const variant = VARIANT.exec(groups[11]!);
  if (variant?.[2]) {
    reading.variant = part(variant[2], starts[11]! + variant[1]!.length);
  }
  return reading;
}
