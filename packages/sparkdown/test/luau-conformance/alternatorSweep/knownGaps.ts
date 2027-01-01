import { readdirSync, readFileSync } from "node:fs";
import type { Keyword } from "./alternators";

export interface SweptCase {
  readonly keyword: Keyword;
  readonly place: string;
  readonly name: string;
}

interface GapGroup {
  readonly keywords: readonly Keyword[];
  readonly places: readonly string[];
  readonly cases: readonly string[];
}

interface KnownGap extends SweptCase {
  readonly ticket: string;
}

const FOLDER = new URL("./gaps/", import.meta.url);

const readGaps = (file: string): KnownGap[] => {
  const ticket = `I-${/^(\d+)\.json$/.exec(file)![1]}`;
  const groups: readonly GapGroup[] = JSON.parse(readFileSync(new URL(file, FOLDER), "utf8"));
  return groups.flatMap(({ keywords, places, cases }) =>
    keywords.flatMap((keyword) => places.flatMap((place) => cases.map((name) => ({ ticket, keyword, place, name })))),
  );
};

export const idOf = ({ keyword, place, name }: SweptCase): string => `\`${keyword}\`, ${place}: ${name}`;

export const KNOWN_GAPS: readonly KnownGap[] = readdirSync(FOLDER)
  .filter((file) => file.endsWith(".json"))
  .flatMap(readGaps);

const TICKETS = new Map<string, string[]>();
for (const gap of KNOWN_GAPS) {
  const id = idOf(gap);
  TICKETS.set(id, [...(TICKETS.get(id) ?? []), gap.ticket]);
}

export const ticketsOf = (swept: SweptCase): readonly string[] => TICKETS.get(idOf(swept)) ?? [];

interface Batch<Case extends { readonly name: string }> {
  readonly name: string;
  readonly keyword: Keyword;
  readonly place: string;
  readonly cases: readonly Case[];
}

export const sweptCases = <Case extends { readonly name: string }>({ keyword, place, cases }: Batch<Case>): (SweptCase & { readonly swept: Case })[] =>
  cases.map((swept) => ({ keyword, place, name: swept.name, swept }));

export const withTitles = <Swept extends Batch<{ readonly name: string }>>(batches: readonly Swept[]): [title: string, batch: Swept][] =>
  batches
    .filter(({ cases }) => cases.length > 0)
    .map((batch) => [`${batch.name}, ${batch.cases.length} case${batch.cases.length === 1 ? "" : "s"}`, batch]);

export const withoutGaps = <Case extends { readonly name: string }, Swept extends Batch<Case>>(batches: readonly Swept[]): [title: string, batch: Swept][] =>
  withTitles(batches.map((batch) => ({ ...batch, cases: batch.cases.filter(({ name }) => ticketsOf({ ...batch, name }).length === 0) })));
