import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { packCorpus } from "../../scripts/corpusBuild";
import { BuiltProgram } from "./BuiltProgram";
import { listCases, readCase, readExemptions, writeCase } from "./caseFiles";
import { caseIdOf, MAIN_FILE, type CorpusCase, type Files, type Step } from "./caseFormat";
import { CasePlayer } from "./CasePlayer";
import { CaseProgram } from "./CaseProgram";
import { CORPUS_ROOT, REPO_ROOT } from "./corpusRoot";
import { replayCase, replayExemptedCase } from "./replayCase";

const scratch = mkdtempSync(join(tmpdir(), "corpus-pack-"));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const project = (...lines: string[]): Files => new Map([[MAIN_FILE, `${lines.join("\n")}\n`]]);

const recorded = (
  name: string,
  files: Files,
  edits: ReadonlyMap<string, Files>,
  steps: readonly Step[],
): CorpusCase => {
  const player = new CasePlayer(new CaseProgram(files, edits));
  return {
    area: "packing",
    name,
    marks: { area: "packing", layer: "story" },
    project: files,
    edits,
    steps,
    expected: steps.map((step) => player.play(step)),
  };
};

describe("the packed-program command", () => {
  const corpusRoot = join(scratch, "corpus");
  const buildRoot = join(scratch, "build");
  const before = project("store count = 1", "scene start", "  Count {count}.", "  Again.", "end");
  const after = project("store count = 1", "scene start", "  Count {count}.", "  Once more.", "end");
  const edits = recorded("edits", before, new Map([["reworded", after]]), [
    { op: "createVm" },
    { op: "run" },
    { op: "standing" },
    { op: "setProgram", edit: "reworded" },
    { op: "run" },
    { op: "run" },
    { op: "standing" },
  ]);
  const plays = recorded("plays", project("scene start", "  Hello.", "end"), new Map(), [
    { op: "createVm" },
    { op: "run" },
  ]);

  let packed: ReturnType<typeof packCorpus>;

  beforeAll(() => {
    writeCase(corpusRoot, plays);
    writeCase(corpusRoot, edits);
    mkdirSync(join(buildRoot, "packing", "gone"), { recursive: true });
    writeFileSync(join(buildRoot, "packing", "gone", "program.bin"), "stale");
    packed = packCorpus(corpusRoot, buildRoot);
  });

  test("writes each case's packed program, and the packed update of each edit step, beside their positions", () => {
    expect(packed).toEqual({ cases: 2, updates: 1 });

    expect(existsSync(join(buildRoot, "packing", "gone"))).toBe(false);
    for (const file of ["program.bin", "program.positions.json", "update-4.bin", "update-4.positions.json"]) {
      expect(existsSync(join(buildRoot, "packing", "edits", file))).toBe(true);
    }
  });

  test("lets a runner with no compiler replay a case, its edit included, from the build folder alone", () => {
    expect(edits.expected[5]).toMatchObject({ stop: { beat: { text: "Once more.\n" } } });
    expect(edits.expected[2]).toMatchObject({ at: "main.sd:4:1", previous: "main.sd:3:1" });
    expect(edits.expected[6]).toMatchObject({ at: "main.sd:5:1", previous: "main.sd:4:1" });
    for (const corpusCase of [plays, edits]) {
      replayCase(readCase(corpusRoot, corpusCase), new BuiltProgram(join(buildRoot, "packing", corpusCase.name)));
    }
  });

  test("gives each address of a program one position, keyed by the address in decimal", () => {
    const positions = JSON.parse(
      readFileSync(join(buildRoot, "packing", "edits", "update-4.positions.json"), "utf8"),
    ) as Record<string, string>;
    expect(Object.keys(positions).length).toBeGreaterThan(0);
    for (const [address, position] of Object.entries(positions)) {
      expect(address).toMatch(/^(0|[1-9][0-9]*)$/);
      expect(position).toMatch(/^main\.sd:[1-9][0-9]*:[1-9][0-9]*$/);
    }
    expect(new Set(Object.values(positions)).size).toBeGreaterThan(1);
  });

  test("refuses a positions file that does not hold exactly the program's addresses", () => {
    const folder = join(buildRoot, "packing", "edits");
    const file = join(folder, "update-4.positions.json");
    const held = readFileSync(file, "utf8");
    const positions = JSON.parse(held) as Record<string, string>;
    const [first] = Object.keys(positions);
    try {
      const { [first!]: _dropped, ...fewer } = positions;
      writeFileSync(file, JSON.stringify(fewer));
      expect(() => new BuiltProgram(folder).update(4)).toThrow(`missing ${first}, extra none`);
      writeFileSync(file, JSON.stringify({ ...positions, "9007199254740991": "main.sd:1:1" }));
      expect(() => new BuiltProgram(folder).update(4)).toThrow("missing none, extra 9007199254740991");
      writeFileSync(file, JSON.stringify({ ...positions, [first!]: "main.sd:0:1" }));
      expect(() => new BuiltProgram(folder).update(4)).toThrow(`gives address ${first} the position "main.sd:0:1"`);
      writeFileSync(file, held.replaceAll("\n", "\r\n"));
      expect(() => new BuiltProgram(folder).update(4)).toThrow("update-4.positions.json holds a carriage return");
    } finally {
      writeFileSync(file, held);
    }
  });

  test("is the command the README names, which packs every case of the corpus into corpus/build", () => {
    const started = Date.now();
    const run = spawnSync(process.execPath, [join(REPO_ROOT, "packages", "sparkdown", "scripts", "packCorpus.mjs")], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(run.status, run.stderr).toBe(0);
    const cases = listCases(CORPUS_ROOT);
    expect(run.stdout).toContain(`Packed ${cases.length} cases`);
    for (const { area, name } of cases) {
      for (const file of ["program.bin", "program.positions.json"]) {
        expect(statSync(join(CORPUS_ROOT, "build", area, name, file)).mtimeMs).toBeGreaterThanOrEqual(started - 1000);
      }
    }
  }, 120_000);

  test("writes, for every case of the corpus, the files a runner with no compiler replays it from", () => {
    const build = join(scratch, "whole");
    const cases = listCases(CORPUS_ROOT);
    const exemptions = readExemptions(CORPUS_ROOT);
    expect(packCorpus(CORPUS_ROOT, build).cases).toBe(cases.length);
    for (const ref of cases) {
      const corpusCase = readCase(CORPUS_ROOT, ref);
      const built = new BuiltProgram(join(build, ref.area, ref.name));
      const exemption = exemptions.get(caseIdOf(ref));
      if (exemption) {
        replayExemptedCase(corpusCase, exemption, built);
      } else {
        replayCase(corpusCase, built);
      }
    }
  });
});
