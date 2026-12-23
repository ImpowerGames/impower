import { readdirSync } from "node:fs";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { listCases, readArea, readExemptions, type CaseRef } from "./caseFiles";
import { caseIdOf, type CorpusCase } from "./caseFormat";
import { CORPUS_ROOT } from "./corpusRoot";
import { replayCase, replayExemptedCase } from "./replayCase";
import { TYPESCRIPT_VM, VM_UNDER_TEST } from "../vmUnderTest";

export const REPLAY_SHARD_COUNT = 16;

export const CASE_TIMEOUT_MS = 300_000;

export const AREA_SETTING = "SPARKDOWN_CORPUS_AREA";

const REPLAY_FILE = /^corpusReplay(\d+)\.test\.ts$/;

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export const shardAreas = (cases: readonly CaseRef[], count: number): string[][] => {
  const sizes = new Map<string, number>();
  for (const { area } of cases) {
    sizes.set(area, (sizes.get(area) ?? 0) + 1);
  }
  const shards = Array.from({ length: count }, () => ({ areas: [] as string[], load: 0 }));
  const areas = [...sizes].sort(([a, x], [b, y]) => y - x || byText(a, b));
  for (const [area, size] of areas) {
    const target = shards.reduce((least, shard) => (shard.load < least.load ? shard : least));
    target.areas.push(area);
    target.load += size;
  }
  return shards.map((shard) => shard.areas);
};

export const replayFileIndex = (fileName: string): number | null => {
  const match = REPLAY_FILE.exec(fileName);
  return match ? Number(match[1]) : null;
};

export const replayFileIndices = (): number[] =>
  readdirSync(dirname(fileURLToPath(import.meta.url)))
    .map(replayFileIndex)
    .filter((index): index is number => index !== null)
    .sort((a, b) => a - b);

export const exemptionsFor = (vm: string): ReturnType<typeof readExemptions> =>
  vm === TYPESCRIPT_VM ? readExemptions(CORPUS_ROOT) : new Map();

export const replayShardOf = (fileUrl: string): void => {
  const fileName = basename(fileURLToPath(fileUrl));
  const index = replayFileIndex(fileName);
  if (index === null || index < 1 || index > REPLAY_SHARD_COUNT) {
    throw new Error(`${fileName} names no replay shard from 1 to ${REPLAY_SHARD_COUNT}.`);
  }
  const cases = listCases(CORPUS_ROOT);
  const exemptions = exemptionsFor(VM_UNDER_TEST);
  const named = process.env[AREA_SETTING];
  if (named && !cases.some(({ area }) => area === named)) {
    throw new Error(`${AREA_SETTING} names no corpus area "${named}"; the areas are ${[...new Set(cases.map(({ area }) => area))].join(", ")}.`);
  }
  const areas = new Set(named ? [named] : shardAreas(cases, REPLAY_SHARD_COUNT)[index - 1]);
  const read = new Map<string, Map<string, CorpusCase>>();
  const readCase = (ref: CaseRef): CorpusCase => {
    if (!read.has(ref.area)) {
      read.set(ref.area, new Map(readArea(CORPUS_ROOT, ref.area).map((corpusCase) => [corpusCase.name, corpusCase])));
    }
    return read.get(ref.area)!.get(ref.name)!;
  };
  for (const ref of cases.filter(({ area }) => areas.has(area))) {
    const id = caseIdOf(ref);
    const exemption = exemptions.get(id);
    if (exemption) {
      test(`${id} still differs at step ${exemption.step}, field ${exemption.field}, as ${exemption.ticket} says`, () => {
        replayExemptedCase(readCase(ref), exemption);
      }, CASE_TIMEOUT_MS);
    } else {
      test(id, () => {
        replayCase(readCase(ref));
      }, CASE_TIMEOUT_MS);
    }
  }
};
