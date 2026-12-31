import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import { caseLinesOf, readArea, writeCase } from "../corpus/caseFiles";
import { MAIN_FILE, type CorpusCase } from "../corpus/caseFormat";
import { CORPUS_ROOT } from "../corpus/corpusRoot";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";
import {
  escapedText,
  UPSTREAM_AREA,
  UPSTREAM_DIR,
  UPSTREAM_SKIPS,
  upstreamCase,
  upstreamCaseName,
  upstreamFiles,
  upstreamOracleSource,
} from "./upstreamCorpus";
import { UPSTREAM_PATCHES } from "./upstreamPatches";

const MAIN_CHUNK = `=${MAIN_FILE.split(".")[0]}`;
const recording = process.env["SPARKDOWN_CORPUS_RECORD"] === "1";
const files = upstreamFiles();
const cased = files.filter((file) => !(file in UPSTREAM_SKIPS));

let vm: LuauVm;

beforeAll(async () => {
  vm = await loadOfficialLuauVm();
});

describe("the vendored upstream Luau conformance files", () => {
  test("are each a corpus case of the Luau layer, or a skip that names the feature Sparkdown lacks", () => {
    expect(Object.keys(UPSTREAM_SKIPS).filter((file) => !files.includes(file))).toEqual([]);
    for (const reason of Object.values(UPSTREAM_SKIPS)) {
      expect(reason).toMatch(/^Sparkdown has no /);
    }
    const heldCases = (): Map<string, CorpusCase> =>
      new Map(readArea(CORPUS_ROOT, UPSTREAM_AREA).map((corpusCase) => [corpusCase.name, corpusCase]));
    let held = heldCases();
    for (const file of files) {
      const name = upstreamCaseName(file);
      if (file in UPSTREAM_SKIPS) {
        expect(held.has(name), `${file} is skipped and has a case`).toBe(false);
        continue;
      }
      const wanted = upstreamCase(file);
      if (recording && !held.has(name)) {
        writeCase(CORPUS_ROOT, wanted);
        held = heldCases();
      }
      const read = held.get(name);
      expect(read && caseLinesOf(read), `the case of ${file}`).toEqual(caseLinesOf(wanted));
    }
    expect([...held.keys()].sort()).toEqual(cased.map(upstreamCaseName).sort());
  });

  test("keep only patches that apply, each naming the feature Sparkdown lacks", () => {
    expect(Object.keys(UPSTREAM_PATCHES).filter((file) => !files.includes(file))).toEqual([]);
    for (const [file, patches] of Object.entries(UPSTREAM_PATCHES)) {
      let source = escapedText(readFileSync(join(UPSTREAM_DIR, file)));
      for (const patch of patches) {
        expect(source.includes(patch.find), `a patch of ${file} finds ${JSON.stringify(patch.find.slice(0, 60))}`).toBe(true);
        expect(patch.reason).toMatch(/^Sparkdown has no /);
        source = source.replace(patch.find, patch.replace);
      }
    }
  });

  test("are UTF-8 text in their cases, with each other byte written as an escape", () => {
    expect(escapedText(new Uint8Array([0x61, 0xe9, 0x62, 0xc3, 0xa9, 0xff]))).toBe("a\\xe9bé\\xff");
  });

  for (const file of cased) {
    test(`${file} runs to its end as its case holds it in the official Luau VM and returns "OK"`, () => {
      const run = vm(upstreamOracleSource(file), { chunkname: MAIN_CHUNK });
      expect(run.error).toBeNull();
      expect(run.returned).toBe("OK");
    });
  }
});
