import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { packCorpus } from "../../scripts/corpusBuild";
import { BuiltProgram } from "./BuiltProgram";
import { listAreas, readArea, readCase, writeCase } from "./caseFiles";
import { caseIdOf, MAIN_FILE, type CorpusCase, type Files, type Step } from "./caseFormat";
import { CasePlayer } from "./CasePlayer";
import { CaseProgram } from "./CaseProgram";
import { CORPUS_ROOT, REPO_ROOT } from "./corpusRoot";
import { replayCase, replayExemptedCase } from "./replayCase";
import { exemptionsFor } from "./replayShards";
import { VM_UNDER_TEST } from "../vmUnderTest";
import { loadProgram, loadProgramUpdate } from "../../src/program/loadProgram";
import { packProgram } from "../../src/program/packProgram";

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

describe("an edit that changes code a declaration runs", () => {
  const before = project("store boosted = boost()", "function boost() return 2 end", "scene start", "  Hi.", "end");
  const after = project("store boosted = boost()", "function boost() return 7 end", "scene start", "  Hi.", "end");
  const steps: Step[] = [
    { op: "createVm" },
    { op: "global", name: "boosted" },
    { op: "setProgram", edit: "boost-more" },
    { op: "global", name: "boosted" },
  ];

  test("runs the declarations again, from the compiled program and from the build folder alike", () => {
    const corpusRoot = join(scratch, "rerun");
    const buildRoot = join(scratch, "rerun-build");
    const rerun = recorded("rerun", before, new Map([["boost-more", after]]), steps);
    expect(rerun.expected[1]).toMatchObject({ value: 2 });
    expect(rerun.expected[2]).toMatchObject({ op: "setProgram", ok: true, declarations: "rerun" });
    expect(rerun.expected[3]).toMatchObject({ value: 7 });
    writeCase(corpusRoot, rerun);
    packCorpus(corpusRoot, buildRoot);
    const folder = join(buildRoot, "packing", "rerun");
    expect(readdirSync(folder).sort()).toEqual([
      "program-3.bin",
      "program.bin",
      "program.positions.json",
      "update-3.bin",
      "update-3.positions.json",
    ]);
    replayCase(readCase(corpusRoot, rerun), new BuiltProgram(folder, new Set(before.keys())));
  });
});

describe("a saved frame that resumes after a tunnel call ends its chunk", () => {
  test("is placed from the build folder as from the compiled program", () => {
    const corpusRoot = join(scratch, "resume");
    const buildRoot = join(scratch, "resume-build");
    const files = project(
      "scene start",
      "  local a = 1",
      "  -> inner ->",
      "  After {a}.",
      "  done",
      "  branch inner",
      "    In {a}.",
      "    ->->",
      "  end",
      "end",
    );
    const resume = recorded("resume", files, new Map(), [{ op: "createVm" }, { op: "run" }, { op: "saveValues" }]);
    expect(resume.expected[2]).toMatchObject({ frames: [{ address: "main.sd:3:3" }, { links: [{ name: "a", frame: 0 }] }] });
    writeCase(corpusRoot, resume);
    packCorpus(corpusRoot, buildRoot);
    replayCase(readCase(corpusRoot, resume), new BuiltProgram(join(buildRoot, "packing", "resume"), new Set(files.keys())));
  });
});

describe("a corpus the pack step cannot read", () => {
  test("refuses it and leaves the previous build in place", () => {
    const corpusRoot = join(scratch, "unreadable");
    const buildRoot = join(scratch, "unreadable-build");
    writeCase(corpusRoot, recorded("plays", project("scene start", "  Hello.", "end"), new Map(), [{ op: "createVm" }]));
    packCorpus(corpusRoot, buildRoot);
    const earlier = join(buildRoot, "from-an-earlier-pack.txt");
    writeFileSync(earlier, "kept\n");
    appendFileSync(join(corpusRoot, "cases", "packing.jsonl"), `${JSON.stringify({ case: "unfinished", marks: { area: "packing", layer: "story" } })}\n`);
    expect(() => packCorpus(corpusRoot, buildRoot)).toThrow(/packing\/unfinished/);
    expect(existsSync(join(buildRoot, "packing", "plays", "program.bin"))).toBe(true);
    expect(readFileSync(earlier, "utf8")).toBe("kept\n");
  });
});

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

  test("writes beside each update the packed program it makes", () => {
    const folder = join(buildRoot, "packing", "edits");
    const read = (file: string) => readFileSync(join(folder, file));
    const updated = loadProgramUpdate(loadProgram(read("program.bin")), read("update-4.bin"));
    expect(Buffer.from(packProgram(updated)).equals(read("program-4.bin"))).toBe(true);
  });

  test("lets a runner with no compiler replay a case, its edit included, from the build folder alone", () => {
    expect(edits.expected[5]).toMatchObject({ stop: { beat: { parts: [{ kind: "text", text: "Once more.\n" }] } } });
    expect(edits.expected[2]).toMatchObject({ at: "main.sd:4:1", previous: "main.sd:3:1" });
    expect(edits.expected[6]).toMatchObject({ at: "main.sd:5:1", previous: "main.sd:4:1" });
    for (const corpusCase of [plays, edits]) {
      const read = readCase(corpusRoot, corpusCase);
      replayCase(read, new BuiltProgram(join(buildRoot, "packing", corpusCase.name), new Set(read.project.keys())));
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

  test("places an instruction of a file a run line loads at its line of that file", () => {
    const files: Files = new Map([
      [MAIN_FILE, 'run "helper"\n\nscene start\n  Value {count}.\n  done\nend\n'],
      ["helper.luau", "count = 7\nif true then\n  count = count + 1\nend\n"],
    ]);
    const positions = Object.values(new CaseProgram(files).positions());
    const helper = positions.filter((position) => position.startsWith("helper.luau:"));
    for (const position of positions) {
      expect(position).toMatch(/^(start|(main\.sd|helper\.luau):[1-9][0-9]*:[1-9][0-9]*)$/);
    }
    expect(helper).toContain("helper.luau:1:1");
    expect(helper).toContain("helper.luau:3:3");
    expect(helper.every((position) => Number(position.split(":")[1]) <= 5)).toBe(true);
  });

  test("refuses a positions file that does not hold exactly the program's addresses", () => {
    const folder = join(buildRoot, "packing", "edits");
    const file = join(folder, "update-4.positions.json");
    const held = readFileSync(file, "utf8");
    const positions = JSON.parse(held) as Record<string, string>;
    const [first] = Object.keys(positions);
    const projectFiles = new Set(edits.project.keys());
    const built = () => new BuiltProgram(folder, projectFiles);
    try {
      const { [first!]: _dropped, ...fewer } = positions;
      writeFileSync(file, JSON.stringify(fewer));
      expect(() => built().update(4)).toThrow(`missing ${first}, extra none`);
      writeFileSync(file, JSON.stringify({ ...positions, "9007199254740991": "main.sd:1:1" }));
      expect(() => built().update(4)).toThrow("missing none, extra 9007199254740991");
      writeFileSync(file, JSON.stringify({ ...positions, [first!]: "main.sd:0:1" }));
      expect(() => built().update(4)).toThrow(`gives address ${first} the position "main.sd:0:1"`);
      for (const position of ["missing.sd:1:1", "con.sd:1:1"]) {
        writeFileSync(file, JSON.stringify({ ...positions, [first!]: position }));
        expect(() => built().update(4)).toThrow(`gives address ${first} the position "${position}"`);
      }
      writeFileSync(file, held.replaceAll("\n", "\r\n"));
      expect(() => built().update(4)).toThrow("update-4.positions.json holds a carriage return");
    } finally {
      writeFileSync(file, held);
    }
  });

  test("is the command the README names, which packs a repository's corpus into its corpus/build", () => {
    const repository = join(scratch, "repository");
    writeCase(join(repository, "corpus"), plays);
    writeCase(join(repository, "corpus"), edits);
    const run = spawnSync(process.execPath, [join(REPO_ROOT, "packages", "sparkdown", "scripts", "packCorpus.mjs"), repository], {
      cwd: scratch,
      encoding: "utf8",
    });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toContain("Packed 2 cases and 1 updates into corpus/build.");
    const build = join(repository, "corpus", "build", "packing");
    for (const file of ["plays/program.bin", "plays/program.positions.json", "edits/update-4.bin", "edits/update-4.positions.json"]) {
      expect(existsSync(join(build, file))).toBe(true);
    }
    replayCase(readCase(join(repository, "corpus"), edits), new BuiltProgram(join(build, "edits"), new Set(edits.project.keys())));
  }, 120_000);

  test("writes, for every case of the corpus, the files a runner with no compiler replays it from", () => {
    const build = join(scratch, "whole");
    const cases = listAreas(CORPUS_ROOT).flatMap((area) => readArea(CORPUS_ROOT, area));
    const exemptions = exemptionsFor(VM_UNDER_TEST);
    expect(packCorpus(CORPUS_ROOT, build).cases).toBe(cases.length);
    for (const corpusCase of cases) {
      const built = new BuiltProgram(join(build, corpusCase.area, corpusCase.name), new Set(corpusCase.project.keys()));
      const exemption = exemptions.get(caseIdOf(corpusCase));
      if (exemption) {
        replayExemptedCase(corpusCase, exemption, built);
      } else {
        replayCase(corpusCase, built);
      }
    }
  });
});
