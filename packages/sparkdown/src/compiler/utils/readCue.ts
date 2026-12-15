import {
  classBody,
  type CodeRange,
  ONIGURUMA_SPACE_RANGES,
  parseRanges,
} from "@impower/textmate-grammar-tree/src/grammar/utils/onigurumaRanges";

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

const CUE_TAIL = `(${WS}*)(${WS}[(][^()\\r\\n]*?[)])?($|${WS}*)(${WS}\\[(?:[^\\[\\r\\n][^\\r\\n]*?)?\\])?`;

const ONLY_CUE_TAIL = new RegExp(`^${CUE_TAIL}${WS}*$`, "u");

const SPEAKER_BEING_WRITTEN = new RegExp(
  `^([^\\r\\n]*[^\\s])${WS}+as${WS}+((?:[a-zA-Z_][a-zA-Z0-9_]*(?:@[a-zA-Z0-9_]*)*)?)$`,
  "u",
);

const SPEAKER_REST = /^[a-zA-Z0-9_@]*/;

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
