const FULL_KEYWORDS = ["cycle", "match"] as const;
const SHORT_KEYWORDS = ["queue", "chain", "shuffle", "shuffle cycle", "plural"] as const;
export const KEYWORDS = [...FULL_KEYWORDS, ...SHORT_KEYWORDS];

export type Keyword = (typeof KEYWORDS)[number];

export const runsFullList = (keyword: Keyword): boolean => (FULL_KEYWORDS as readonly string[]).includes(keyword);

export const playsInRandomOrder = (keyword: Keyword): boolean => keyword.startsWith("shuffle");

const VALUES: Partial<Record<Keyword, string>> = { match: "1", plural: "(1)" };
const KEYS: Partial<Record<Keyword, readonly [first: string, other: string]>> = {
  match: ["1 => ", "other => "],
  plural: ["one => ", "other => "],
};

export const passValue = (keyword: Keyword): string | undefined => (keyword === "match" ? "i" : keyword === "plural" ? "(i)" : undefined);

export const headOf = (keyword: Keyword, value = VALUES[keyword]): string =>
  VALUES[keyword] === undefined ? keyword : `${keyword}${value!.startsWith("(") ? "" : " "}${value}`;

export const armsOf = (keyword: Keyword, first: string, other?: string): string[] => {
  const [firstKey, otherKey] = KEYS[keyword] ?? ["", ""];
  return [`${firstKey}${first}`, ...(other === undefined ? [] : [`${otherKey}${other}`])];
};

export const oneLine = (keyword: Keyword, first: string, other?: string, value?: string): string =>
  `${headOf(keyword, value)} | ${armsOf(keyword, first, other).join(" | ")} end`;

export const touching = (keyword: Keyword, first: string, other: string, value?: string): string =>
  `${headOf(keyword, value)}|${armsOf(keyword, first, other).join("|")} end`;

export const overLines = (keyword: Keyword, first: string, other?: string, value?: string): string[] => [
  headOf(keyword, value),
  ...armsOf(keyword, first, other)
    .flatMap((arm) => `| ${arm}`.split("\n"))
    .map((line) => `  ${line}`),
  "end",
];

export const otherArm = (keyword: Keyword, first: string, other: string): string => (playsInRandomOrder(keyword) ? first : other);

export const indented = (lines: readonly string[], by = 2): string[] => lines.map((line) => " ".repeat(by) + line);
