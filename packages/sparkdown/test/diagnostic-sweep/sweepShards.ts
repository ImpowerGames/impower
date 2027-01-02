import { readdirSync } from "node:fs";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { REPO_ROOT } from "../corpus/corpusRoot";
import { distinctScripts, repositoryScripts, type RepositoryScript } from "../corpus/repositoryScripts";
import { ScriptSweeper } from "./diagnosticFaults";

export const SWEEP_SHARD_COUNT = 16;

const SCRIPT_TIMEOUT_MS = 300_000;

const BUILTINS_FILE = "packages/sparkdown/src/compiler/builtins/builtins.sd";

const SWEEP_FILE = /^diagnosticSweep(\d+)\.test\.ts$/;

export const sweepFileIndices = (): number[] =>
  readdirSync(dirname(fileURLToPath(import.meta.url)))
    .map((name) => SWEEP_FILE.exec(name)?.[1])
    .filter((index) => index !== undefined)
    .map(Number)
    .sort((a, b) => a - b);

export const shardScripts = (scripts: readonly RepositoryScript[], index: number): RepositoryScript[] =>
  scripts.filter((_, at) => at % SWEEP_SHARD_COUNT === index - 1);

export const sweepShardOf = (fileUrl: string): void => {
  const fileName = basename(fileURLToPath(fileUrl));
  const index = Number(SWEEP_FILE.exec(fileName)?.[1]);
  if (!(index >= 1 && index <= SWEEP_SHARD_COUNT)) {
    throw new Error(`${fileName} names no sweep shard from 1 to ${SWEEP_SHARD_COUNT}.`);
  }
  const unseeded = new ScriptSweeper(false);
  const seeded = new ScriptSweeper(true);
  for (const { path, text } of shardScripts(distinctScripts(repositoryScripts(REPO_ROOT)), index)) {
    test(path, async () => {
      const useBuiltinsPrelude = path !== BUILTINS_FILE;
      expect({ unseeded: await unseeded.faults(text, useBuiltinsPrelude), seeded: await seeded.faults(text, useBuiltinsPrelude) }, path).toEqual({
        unseeded: [],
        seeded: [],
      });
    }, SCRIPT_TIMEOUT_MS);
  }
};
