import { coded } from "./reportText";

const listed = (matches: readonly string[]) => matches.map((match) => `\`${match}\``).join(", ");

const withMatches = (code: string, values: Record<string, string>, matches: readonly string[]): string => {
  if (matches.length === 0) return coded(code, values);
  return matches.length === 1
    ? coded(`${code}-with-match`, { ...values, match: matches[0]! })
    : coded(`${code}-with-matches`, { ...values, matches: listed(matches) });
};

const written = (matches: readonly (string | undefined)[]): string[] => matches.filter((match): match is string => !!match);

export const unresolvedPath = (path: string, ...matches: (string | undefined)[]): string => withMatches("unresolved-path", { path }, written(matches));

export const refusedPath = (path: string, ...matches: (string | undefined)[]): string => withMatches("refused-path", { path }, written(matches));

export const undeclaredKey = (property: string, table: string, ...matches: (string | undefined)[]): string =>
  withMatches("undeclared-key", { property, table }, written(matches));

export const undeclaredProperty = (property: string, owner: string, ...matches: (string | undefined)[]): string =>
  withMatches("undeclared-property", { property, owner }, written(matches));

export const unknownProperty = (property: string, owner: string, declaration: string, ...matches: (string | undefined)[]): string =>
  withMatches("unknown-property", { property, owner, declaration }, written(matches));

export const unknownPropertyInTable = (property: string, owner: string, block: string, ...matches: (string | undefined)[]): string =>
  withMatches("unknown-property-in-table", { property, owner, block }, written(matches));

export const nilReport = (code: "nil-changes-nothing" | "nil-outside-override", owner: string, property: string, from: { kind?: string; source?: string } = {}): string => {
  if (from.kind) return coded(`${code}-inherited-from-kind`, { owner, property, kind: from.kind });
  if (from.source) return coded(`${code}-inherited`, { owner, property, source: from.source });
  return code === "nil-outside-override" ? coded(code) : coded(code, { owner, property });
};

export const isUnresolved = (text: string, type?: string): boolean =>
  /(?:^|[\s:|])(?:unresolved|refused)-(?:name|path|type|variable)\b/.test(text) && (type === undefined || text.includes(`"type":"${type}"`));
