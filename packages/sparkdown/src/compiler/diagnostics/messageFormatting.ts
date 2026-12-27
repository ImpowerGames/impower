import { editDistance } from "./stringDistance";

export const closeMatchDistance = (name: string): number =>
  Math.min(2, Math.floor(name.length / 3));

export const closeMatches = (
  name: string,
  candidates: Iterable<string>,
  measured?: () => void,
): string[] => {
  const bound = closeMatchDistance(name);
  const matches = new Map<string, number>();
  for (const candidate of candidates) {
    if (
      candidate === name ||
      candidate.startsWith("$") ||
      matches.has(candidate) ||
      Math.abs(candidate.length - name.length) > bound
    ) {
      continue;
    }
    measured?.();
    const distance = editDistance(name, candidate);
    if (distance <= bound) {
      matches.set(candidate, distance);
    }
  }
  return [...matches].sort(([, a], [, b]) => a - b).map(([match]) => match);
};

export const closeMatch = (
  name: string,
  candidates: Iterable<string>,
  measured?: () => void,
): string | undefined => {
  const matches = closeMatches(name, candidates, measured);
  return matches.length === 1 ? matches[0] : undefined;
};

export interface CloseMatchData {
  closeMatch: { name: string; match: string; others?: string[] };
  expect: string;
}

export const closeMatchData = (
  name: string,
  candidates: Iterable<string>,
  measured?: () => void,
): CloseMatchData | undefined => {
  const match = closeMatch(name, candidates, measured);
  return match === undefined ? undefined : closeMatchDataOf(name, match);
};

export const closeMatchDataOf = (
  name: string,
  match: string,
  others: readonly string[] = [],
): CloseMatchData => ({
  closeMatch: { name, match, ...(others.length > 0 ? { others: [...others] } : {}) },
  expect: name,
});

export const closeMatchOf = (
  data: unknown,
): { name: string; match: string } | undefined => {
  const found = (data as Partial<CloseMatchData> | undefined)?.closeMatch;
  return typeof found?.name === "string" && typeof found?.match === "string"
    ? { name: found.name, match: found.match }
    : undefined;
};

export const closeMatchesOf = (data: unknown): string[] => {
  const closest = closeMatchOf(data);
  const others = (data as Partial<CloseMatchData> | undefined)?.closeMatch?.others;
  return closest
    ? [closest.match, ...(Array.isArray(others) ? others.filter((other) => typeof other === "string") : [])]
    : [];
};

export const expectedTextOf = (data: unknown): string | undefined => {
  const expected = (data as { expect?: unknown } | null | undefined)?.expect;
  return typeof expected === "string" ? expected : undefined;
};

export type FixKind = "name" | "note";

const NAME_CHARACTER = /[\p{L}\p{N}_-]/u;

const edgesName = (character: string): boolean => character === "@" || NAME_CHARACTER.test(character);

const restOfLine = (text: string, from: number) => {
  const end = text.slice(from).search(/\r?\n/);
  return end < 0 ? text.slice(from) : text.slice(from, from + end);
};

export const stillExpected = (
  text: string,
  from: number,
  to: number,
  expect: string,
  kind?: FixKind,
): boolean => {
  if (from < 0 || to > text.length || text.slice(from, to) !== expect) {
    return false;
  }
  if (kind === "name") {
    const continuesBefore =
      edgesName(expect.charAt(0)) &&
      (NAME_CHARACTER.test(text.charAt(from - 1)) ||
        (text.charAt(from - 1) === "@" && NAME_CHARACTER.test(text.charAt(from - 2))));
    const continuesAfter =
      edgesName(expect.charAt(expect.length - 1)) &&
      (NAME_CHARACTER.test(text.charAt(to)) ||
        (text.charAt(to) === "@" && NAME_CHARACTER.test(text.charAt(to + 1))));
    return !continuesBefore && !continuesAfter;
  }
  if (kind === "note") {
    return !restOfLine(text, to).trim();
  }
  return true;
};

export const formatList = (arr: string[]) => {
  const quotedList = arr.map((c) => `'${c}'`);
  return quotedList.length === 1
    ? quotedList[0]
    : quotedList.length === 2
      ? `${quotedList[0]} or ${quotedList[1]}`
      : quotedList.slice(0, -1).join(", ") + `, or ${quotedList.at(-1)}`;
};

function decimals(value: number): number {
  const text = String(value);
  const exponent = text.match(/e-(\d+)$/);
  if (exponent) return Number(exponent[1]) + (text.split("e")[0]!.split(".")[1]?.length ?? 0);
  return text.split(".")[1]?.length ?? 0;
}

const significant = (value: number) => +value.toPrecision(12);

export function formatFieldNumber(value: number, step?: number, previous?: string): string {
  if (decimals(significant(value)) > 20) return String(significant(value));
  const digits = Math.max(step ? decimals(step) : 0, decimals(significant(value)));
  const previousDigits = previous?.match(/\.(\d+)/)?.[1]?.length ?? 0;
  let text = significant(value).toFixed(Math.min(20, Math.max(digits, previousDigits)));
  if (text.includes(".")) {
    const [whole, fraction = ""] = text.split(".");
    let trimmed = fraction;
    while (trimmed.length > previousDigits && trimmed.endsWith("0")) trimmed = trimmed.slice(0, -1);
    text = trimmed ? `${whole}.${trimmed}` : whole!;
  }
  return text === "-0" ? "0" : text;
}

export function nudgeFieldNumber(
  value: number,
  direction: number,
  [step, min, max]: readonly [number, number, number],
): number {
  return significant(Math.min(max, Math.max(min, value + direction * step)));
}

export const ADD_ASSET_COMMAND = "sparkdown.addAsset";

export const FILE_ASSET_TYPES = ["image", "audio", "video", "font"] as const;

export type FileAssetType = (typeof FILE_ASSET_TYPES)[number];

export interface MissingAsset {
  name: string;
  type: FileAssetType;
  root?: string;
}

export interface MissingAssetData {
  missingAsset: MissingAsset;
}

export const isFileAssetType = (type: unknown): type is FileAssetType =>
  FILE_ASSET_TYPES.includes(type as FileAssetType);

export const missingAssetData = (
  name: string,
  type: string | undefined,
): MissingAssetData | undefined =>
  name && isFileAssetType(type) ? { missingAsset: { name, type } } : undefined;

export const missingAssetArgument = (value: unknown): MissingAsset | undefined => {
  const found = value as Partial<MissingAsset> | null | undefined;
  if (typeof found?.name !== "string" || !found.name || !isFileAssetType(found.type)) {
    return undefined;
  }
  return typeof found.root === "string" && found.root
    ? { name: found.name, type: found.type, root: found.root }
    : { name: found.name, type: found.type };
};

export const missingAssetOf = (data: unknown): MissingAsset | undefined =>
  missingAssetArgument(
    (data as Partial<MissingAssetData> | null | undefined)?.missingAsset,
  );

export const takesTimeMessage = (key: string, example: string): string => `\`${key}\` takes a time in seconds or \`ms\`/\`s\` (e.g. \`${key} = ${example}\`).`;

export const wantsBlockMessage = (block: string): string => `Expected this to be '${block}', but got 'string'`;
