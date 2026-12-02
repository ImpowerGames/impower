import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  EDITS_FOLDER,
  EXPECTED_FILE,
  MARKS_FILE,
  STEPS_FILE,
  caseIdOf,
  type CorpusCase,
  type Exemption,
  type Files,
  type Step,
} from "./caseFormat";
import { checkedExemption, checkedMarks, checkedRecord, checkedSteps } from "./caseSchema";

const CASES_FOLDER = "cases";
const EXEMPTIONS_FOLDER = "exemptions";
const EXEMPTIONS_EXTENSION = ".jsonl";

const RESERVED = new Set([MARKS_FILE, STEPS_FILE, EXPECTED_FILE, EDITS_FOLDER]);

export interface CaseRef {
  readonly area: string;
  readonly name: string;
}

export const caseFolder = (corpusRoot: string, ref: CaseRef): string =>
  join(corpusRoot, CASES_FOLDER, ref.area, ref.name);

const foldersIn = (folder: string): string[] =>
  existsSync(folder)
    ? readdirSync(folder, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
    : [];

const filesUnder = (folder: string, skipped: ReadonlySet<string> = new Set()): Map<string, string> => {
  const files = new Map<string, string>();
  const walk = (inside: string, prefix: string, skip: ReadonlySet<string>) => {
    for (const entry of readdirSync(inside, { withFileTypes: true })) {
      if (skip.has(entry.name)) {
        continue;
      }
      const path = `${prefix}${entry.name}`;
      if (entry.isDirectory()) {
        walk(join(inside, entry.name), `${path}/`, new Set());
      } else {
        files.set(path, readFileSync(join(inside, entry.name), "utf8"));
      }
    }
  };
  walk(folder, "", skipped);
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
};

const linesOf = (text: string): string[] => text.split("\n").filter((line) => line.trim() !== "");

const checkEdits = (id: string, steps: readonly Step[], edits: ReadonlyMap<string, Files>): void => {
  steps.forEach((step, index) => {
    if (step.op === "setProgram" && !edits.has(step.edit)) {
      throw new Error(
        `Step ${index + 1} of ${id} applies the edit ${step.edit}, and the case holds no ${EDITS_FOLDER}/${step.edit} folder.`,
      );
    }
  });
};

export const listCases = (corpusRoot: string): CaseRef[] =>
  foldersIn(join(corpusRoot, CASES_FOLDER)).flatMap((area) =>
    foldersIn(join(corpusRoot, CASES_FOLDER, area)).map((name) => ({ area, name })),
  );

export const readCase = (corpusRoot: string, ref: CaseRef): CorpusCase => {
  const folder = caseFolder(corpusRoot, ref);
  const id = caseIdOf(ref);
  const marks = checkedMarks(
    JSON.parse(readFileSync(join(folder, MARKS_FILE), "utf8")),
    `${id}/${MARKS_FILE}`,
  );
  if (marks.area !== ref.area) {
    throw new Error(`${id}/${MARKS_FILE} marks the case as area ${marks.area}, and it is filed under ${ref.area}.`);
  }
  const steps = checkedSteps(
    JSON.parse(readFileSync(join(folder, STEPS_FILE), "utf8")),
    `${id}/${STEPS_FILE}`,
  );
  const expected = linesOf(readFileSync(join(folder, EXPECTED_FILE), "utf8")).map((line, index) =>
    checkedRecord(JSON.parse(line), `${id}/${EXPECTED_FILE} line ${index + 1}`),
  );
  if (expected.length !== steps.length) {
    throw new Error(
      `${id} holds ${steps.length} steps and ${expected.length} expected records, and a case holds one record for each step.`,
    );
  }
  const editsFolder = join(folder, EDITS_FOLDER);
  const edits = new Map(
    foldersIn(editsFolder).map((edit) => [edit, filesUnder(join(editsFolder, edit))]),
  );
  checkEdits(id, steps, edits);
  return { ...ref, marks, project: filesUnder(folder, RESERVED), edits, steps, expected };
};

const writeFiles = (folder: string, files: Files): void => {
  for (const [path, text] of files) {
    const segments = path.split("/");
    if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
      throw new Error(`A case's file is named by a path inside its folder, and ${path} is not one.`);
    }
    const file = join(folder, ...segments);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
};

export const writeCase = (corpusRoot: string, corpusCase: CorpusCase): void => {
  const id = caseIdOf(corpusCase);
  const marks = checkedMarks(corpusCase.marks, `The marks of ${id}`);
  const steps = checkedSteps(corpusCase.steps, `The steps of ${id}`);
  const expected = corpusCase.expected.map((record, index) =>
    checkedRecord(record, `Record ${index + 1} of ${id}`),
  );
  checkEdits(id, steps, corpusCase.edits);
  for (const path of corpusCase.project.keys()) {
    if (RESERVED.has(path.split("/")[0]!)) {
      throw new Error(`${path} is a name the case folder keeps for itself, so no project file of ${id} can have it.`);
    }
  }
  const folder = caseFolder(corpusRoot, corpusCase);
  rmSync(folder, { recursive: true, force: true });
  writeFiles(folder, corpusCase.project);
  for (const [edit, files] of corpusCase.edits) {
    writeFiles(join(folder, EDITS_FOLDER, edit), files);
  }
  writeFiles(
    folder,
    new Map([
      [MARKS_FILE, `${JSON.stringify(marks, null, 2)}\n`],
      [STEPS_FILE, `[\n${steps.map((step) => `  ${JSON.stringify(step)}`).join(",\n")}\n]\n`],
      [EXPECTED_FILE, `${expected.map((record) => JSON.stringify(record)).join("\n")}\n`],
    ]),
  );
};

export const readExemptions = (corpusRoot: string): Map<string, Exemption> => {
  const folder = join(corpusRoot, EXEMPTIONS_FOLDER);
  const exemptions = new Map<string, Exemption>();
  if (!existsSync(folder)) {
    return exemptions;
  }
  for (const file of readdirSync(folder).sort()) {
    if (!file.endsWith(EXEMPTIONS_EXTENSION)) {
      continue;
    }
    const area = file.slice(0, -EXEMPTIONS_EXTENSION.length);
    linesOf(readFileSync(join(folder, file), "utf8")).forEach((line, index) => {
      const exemption = checkedExemption(
        JSON.parse(line),
        `${EXEMPTIONS_FOLDER}/${file} line ${index + 1}`,
      );
      exemptions.set(caseIdOf({ area, name: exemption.case }), exemption);
    });
  }
  return exemptions;
};
