import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BASE_PROGRAM, binaryFile, factsFile, positionsFile, updateProgram } from "../test/corpus/buildFiles";
import { listAreas, readArea } from "../test/corpus/caseFiles";
import { CaseProgram } from "../test/corpus/CaseProgram";

const CORPUS_FOLDER = "corpus";
const BUILD_FOLDER = "build";

export interface PackedCorpus {
  readonly cases: number;
  readonly updates: number;
}

const writeProgram = (folder: string, name: string, program: CaseProgram): void => {
  writeFileSync(join(folder, binaryFile(name)), program.packed);
  writeFileSync(join(folder, positionsFile(name)), `${JSON.stringify(program.positions(), null, 2)}\n`);
};

export function packCorpus(corpusRoot: string, buildRoot: string): PackedCorpus {
  const cases = listAreas(corpusRoot).flatMap((area) => readArea(corpusRoot, area));
  rmSync(buildRoot, { recursive: true, force: true });
  let updates = 0;
  for (const corpusCase of cases) {
    const folder = join(buildRoot, corpusCase.area, corpusCase.name);
    mkdirSync(folder, { recursive: true });
    const program = new CaseProgram(corpusCase.project, corpusCase.edits);
    writeProgram(folder, BASE_PROGRAM, program);
    corpusCase.steps.forEach((step, index) => {
      if (step.op === "setProgram") {
        const facts = program.update(index + 1, step.edit);
        writeProgram(folder, updateProgram(index + 1), program);
        writeFileSync(join(folder, factsFile(updateProgram(index + 1))), `${JSON.stringify(facts)}\n`);
        updates += 1;
      }
    });
  }
  return { cases: cases.length, updates };
}

export function main(repo: string): void {
  const corpusRoot = join(repo, CORPUS_FOLDER);
  const packed = packCorpus(corpusRoot, join(corpusRoot, BUILD_FOLDER));
  console.log(`Packed ${packed.cases} cases and ${packed.updates} updates into ${CORPUS_FOLDER}/${BUILD_FOLDER}.`);
}
