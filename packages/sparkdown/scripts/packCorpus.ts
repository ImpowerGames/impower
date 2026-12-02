import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { listCases, readCase } from "../test/corpus/caseFiles";
import { CaseProgram } from "../test/corpus/CaseProgram";

const CORPUS_FOLDER = "corpus";
const BUILD_FOLDER = "build";

export interface PackedCorpus {
  readonly cases: number;
  readonly updates: number;
}

const writeProgram = (folder: string, name: string, program: CaseProgram): void => {
  writeFileSync(join(folder, `${name}.bin`), program.packed);
  writeFileSync(
    join(folder, `${name}.positions.json`),
    `${JSON.stringify(program.positions(), null, 2)}\n`,
  );
};

export function packCorpus(corpusRoot: string, buildRoot: string): PackedCorpus {
  rmSync(buildRoot, { recursive: true, force: true });
  const cases = listCases(corpusRoot);
  let updates = 0;
  for (const ref of cases) {
    const corpusCase = readCase(corpusRoot, ref);
    const folder = join(buildRoot, ref.area, ref.name);
    mkdirSync(folder, { recursive: true });
    const program = new CaseProgram(corpusCase.project);
    writeProgram(folder, "program", program);
    corpusCase.steps.forEach((step, index) => {
      if (step.op === "setProgram") {
        program.edit(corpusCase.edits.get(step.edit)!);
        writeProgram(folder, `update-${index + 1}`, program);
        updates += 1;
      }
    });
  }
  return { cases: cases.length, updates };
}

export function main(repo: string): void {
  const corpusRoot = join(repo, CORPUS_FOLDER);
  const packed = packCorpus(corpusRoot, join(corpusRoot, BUILD_FOLDER));
  console.log(
    `Packed ${packed.cases} cases and ${packed.updates} updates into ${CORPUS_FOLDER}/${BUILD_FOLDER}.`,
  );
}
