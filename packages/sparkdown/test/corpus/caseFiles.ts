import { randomUUID } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  EDITS_FOLDER,
  EXPECTED_FILE,
  MAIN_FILE,
  MARKS_FILE,
  PORTABLE_PATH_PART,
  STORY_FIELDS,
  TOP_LEVEL_POSITION,
  STEPS_FILE,
  caseIdOf,
  type CaseMarks,
  type CorpusCase,
  type Exemption,
  type Files,
  type Step,
  type StepRecord,
} from "./caseFormat";
import { checkedExemption, checkedMarks, checkedRecord, checkedSteps } from "./caseSchema";
import { checkCorpusText, parseCorpusJson, readCorpusText } from "./corpusText";

const CASES_FOLDER = "cases";
const EXEMPTIONS_FOLDER = "exemptions";
const EXEMPTIONS_EXTENSION = ".jsonl";

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

const LOCK_SUFFIX = ".lock";

const RESERVED = new Set([MARKS_FILE, STEPS_FILE, EXPECTED_FILE, EDITS_FOLDER]);

const POSITION_FIELDS = new Set(["site", "address", "at", "previous", "restsAfter", "declaration"]);

export interface CaseRef {
  readonly area: string;
  readonly name: string;
}

export const caseFolder = (corpusRoot: string, ref: CaseRef): string =>
  join(corpusRoot, CASES_FOLDER, ref.area, ref.name);

const byPath = <T>(entries: Iterable<[string, T]>): Map<string, T> =>
  new Map([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

const foldersIn = (folder: string): string[] =>
  existsSync(folder)
    ? readdirSync(folder, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
    : [];

const filesUnder = (folder: string, id: string): Map<string, string> => {
  const files: [string, string][] = [];
  const walk = (inside: string, prefix: string) => {
    const entries = readdirSync(inside, { withFileTypes: true });
    if (entries.length === 0 && prefix !== "") {
      throw new Error(`${id}/${prefix.slice(0, -1)} is an empty folder, and a case holds none.`);
    }
    for (const entry of entries) {
      const path = `${prefix}${entry.name}`;
      if (entry.isDirectory()) {
        walk(join(inside, entry.name), `${path}/`);
      } else {
        files.push([path, readCorpusText(join(inside, entry.name), `${id}/${path}`)]);
      }
    }
  };
  walk(folder, "");
  return byPath(files);
};

const linesOf = (text: string, where: string): string[] => {
  checkCorpusText(text, where);
  if (text !== "" && !text.endsWith("\n")) {
    throw new Error(`${where} does not end its last line with a line feed.`);
  }
  const lines = text.split("\n").slice(0, -1);
  lines.forEach((line, index) => {
    if (line.trim() === "") {
      throw new Error(`${where} line ${index + 1} is blank, and each line holds one JSON object.`);
    }
  });
  return lines;
};

const checkName = (kind: string, name: string): void => {
  if (!NAME.test(name)) {
    throw new Error(`The ${kind} ${name} is not lowercase words and numbers joined by hyphens.`);
  }
};

const checkSegments = (path: string, fail: () => never): string[] => {
  const segments = path.split("/");
  const portable = (segment: string): boolean =>
    PORTABLE_PATH_PART.test(segment) && !DEVICE_NAME.test(segment.split(".")[0]!.toLowerCase());
  if (!segments.every(portable)) {
    fail();
  }
  return segments;
};

const checkEdits = (
  id: string,
  steps: readonly Step[],
  project: Files,
  edits: ReadonlyMap<string, Files>,
): void => {
  const applied = new Set<string>();
  steps.forEach((step, index) => {
    if (step.op !== "setProgram") {
      return;
    }
    if (!edits.has(step.edit)) {
      throw new Error(
        `Step ${index + 1} of ${id} applies the edit ${step.edit}, and the case holds no ${EDITS_FOLDER}/${step.edit} folder.`,
      );
    }
    applied.add(step.edit);
  });
  for (const [edit, files] of edits) {
    if (!applied.has(edit)) {
      throw new Error(`${id} holds the edit ${edit}, and no step applies it.`);
    }
    for (const path of files.keys()) {
      if (!project.has(path)) {
        throw new Error(`The edit ${edit} of ${id} replaces ${path}, and the project holds no such file.`);
      }
    }
  }
};

const checkSaves = (id: string, steps: readonly Step[], expected: readonly StepRecord[]): void => {
  const written = new Map<string, boolean>();
  steps.forEach((step, index) => {
    if (step.op === "toSave") {
      if (written.has(step.as)) {
        throw new Error(`Step ${index + 1} of ${id} names its save ${step.as}, and an earlier step took that name.`);
      }
      written.set(step.as, (expected[index] as { ok: boolean }).ok);
    } else if (step.op === "loadSave") {
      const saved = written.get(step.save);
      if (saved === undefined) {
        throw new Error(`Step ${index + 1} of ${id} loads the save ${step.save}, and no earlier step wrote it.`);
      }
      if (!saved) {
        throw new Error(`Step ${index + 1} of ${id} loads the save ${step.save}, and the step that would have written it declined.`);
      }
    }
  });
};

const checkPositions = (id: string, project: Files, expected: readonly StepRecord[]): void => {
  const visit = (inside: unknown, index: number): void => {
    if (inside === null || typeof inside !== "object") {
      return;
    }
    for (const [key, value] of Object.entries(inside)) {
      if (STORY_FIELDS.has(key)) {
        continue;
      }
      if (POSITION_FIELDS.has(key) && typeof value === "string" && value !== TOP_LEVEL_POSITION) {
        const file = value.slice(0, value.indexOf(":"));
        if (!project.has(file)) {
          throw new Error(`${id}/${EXPECTED_FILE} line ${index + 1} places ${key} at ${value}, and the project holds no ${file}.`);
        }
      } else {
        visit(value, index);
      }
    }
  };
  expected.forEach((record, index) => visit(record, index));
};

const checkPaths = (id: string, files: Files): void => {
  const folded = new Map<string, string>();
  for (const path of files.keys()) {
    const segments = checkSegments(path, () => {
      throw new Error(`${id} names a file ${path}, which is not a portable path inside its folder.`);
    });
    const other = folded.get(path.toLowerCase());
    if (other !== undefined) {
      throw new Error(`${id} names the files ${other} and ${path}, which a file system that ignores case holds as one.`);
    }
    folded.set(path.toLowerCase(), path);
    const first = segments[0]!;
    if (!RESERVED.has(first) && RESERVED.has(first.toLowerCase())) {
      throw new Error(`${id} names a file ${path}, which a file system that ignores case puts at ${first.toLowerCase()}.`);
    }
  }
  const folders = new Map<string, string>();
  for (const path of files.keys()) {
    const segments = path.split("/");
    for (let end = 1; end < segments.length; end += 1) {
      const folder = segments.slice(0, end).join("/");
      const file = folded.get(folder.toLowerCase());
      if (file !== undefined) {
        throw new Error(`${id} names a file ${path} inside ${file}, which is a file.`);
      }
      const spelled = folders.get(folder.toLowerCase());
      if (spelled !== undefined && spelled !== folder) {
        throw new Error(`${id} spells one folder both ${spelled} and ${folder}, which a file system that ignores case holds as one.`);
      }
      folders.set(folder.toLowerCase(), folder);
    }
  }
};

const checkRecordedFrom = (id: string, marks: CaseMarks): void => {
  const file = marks.recordedFrom?.file;
  if (file !== undefined) {
    checkSegments(file, () => {
      throw new Error(`${id}/${MARKS_FILE} records the case from ${file}, which is not a path inside the repository.`);
    });
  }
};

const required = (files: Files, path: string, id: string): string => {
  const text = files.get(path);
  if (text === undefined) {
    throw new Error(`${id} holds no ${path}.`);
  }
  return text;
};

export const parseCase = (ref: CaseRef, files: Files): CorpusCase => {
  checkName("area", ref.area);
  checkName("case name", ref.name);
  const id = caseIdOf(ref);
  const project = new Map<string, string>();
  const edits = new Map<string, Map<string, string>>();
  checkPaths(id, files);
  for (const [path, text] of files) {
    checkCorpusText(text, `${id}/${path}`);
    const [first, ...rest] = path.split("/");
    if (first === EDITS_FOLDER) {
      const [edit, ...inside] = rest;
      if (edit === undefined || inside.length === 0) {
        throw new Error(`${id}/${path} is not inside the folder of an edit.`);
      }
      checkName("edit", edit);
      if (!edits.has(edit)) {
        edits.set(edit, new Map());
      }
      edits.get(edit)!.set(inside.join("/"), text);
    } else if (RESERVED.has(first!)) {
      if (rest.length > 0) {
        throw new Error(`${id} names a file ${path} inside ${first}, which is a file.`);
      }
    } else {
      project.set(path, text);
    }
  }
  if (!project.has(MAIN_FILE)) {
    throw new Error(`${id} holds no ${MAIN_FILE}, the script its story is compiled from.`);
  }
  const marksWhere = `${id}/${MARKS_FILE}`;
  const marks = checkedMarks(parseCorpusJson(required(files, MARKS_FILE, id), marksWhere), marksWhere);
  if (marks.area !== ref.area) {
    throw new Error(`${marksWhere} marks the case as area ${marks.area}, and it is filed under ${ref.area}.`);
  }
  checkRecordedFrom(id, marks);
  const stepsWhere = `${id}/${STEPS_FILE}`;
  const steps = checkedSteps(parseCorpusJson(required(files, STEPS_FILE, id), stepsWhere), stepsWhere);
  const expectedWhere = `${id}/${EXPECTED_FILE}`;
  const expected = linesOf(required(files, EXPECTED_FILE, id), expectedWhere).map((line, index) => {
    const where = `${expectedWhere} line ${index + 1}`;
    return checkedRecord(parseCorpusJson(line, where), where);
  });
  if (expected.length !== steps.length) {
    throw new Error(
      `${id} holds ${steps.length} steps and ${expected.length} expected records, and a case holds one record for each step.`,
    );
  }
  expected.forEach((record, index) => {
    if (record.op !== steps[index]!.op) {
      throw new Error(`${expectedWhere} line ${index + 1} is the record of ${record.op}, and step ${index + 1} is ${steps[index]!.op}.`);
    }
  });
  checkEdits(id, steps, project, edits);
  checkSaves(id, steps, expected);
  checkPositions(id, project, expected);
  return {
    area: ref.area,
    name: ref.name,
    marks,
    project: byPath(project),
    edits: byPath([...edits].map(([edit, inside]) => [edit, byPath(inside)])),
    steps,
    expected,
  };
};

export const caseFilesOf = (corpusCase: CorpusCase): Files =>
  byPath([
    ...corpusCase.project,
    ...[...corpusCase.edits].flatMap(([edit, files]) =>
      [...files].map(([path, text]): [string, string] => [`${EDITS_FOLDER}/${edit}/${path}`, text]),
    ),
    [MARKS_FILE, `${JSON.stringify(corpusCase.marks, null, 2)}\n`],
    [STEPS_FILE, `[\n${corpusCase.steps.map((step) => `  ${JSON.stringify(step)}`).join(",\n")}\n]\n`],
    [EXPECTED_FILE, `${corpusCase.expected.map((record) => JSON.stringify(record)).join("\n")}\n`],
  ]);

export const listCases = (corpusRoot: string): CaseRef[] =>
  foldersIn(join(corpusRoot, CASES_FOLDER)).flatMap((area) =>
    foldersIn(join(corpusRoot, CASES_FOLDER, area)).map((name) => ({ area, name })),
  );

export const readCase = (corpusRoot: string, ref: CaseRef): CorpusCase =>
  parseCase(ref, filesUnder(caseFolder(corpusRoot, ref), caseIdOf(ref)));

const sameSource = (held: CaseMarks["recordedFrom"], written: CaseMarks["recordedFrom"]): boolean =>
  held?.file === written?.file && held?.test === written?.test;

const checkLeftovers = (folder: string, ref: CaseRef, id: string): void => {
  const lock = `${ref.name}${LOCK_SUFFIX}`;
  const leftover = readdirSync(dirname(folder)).find((entry) => entry.startsWith(`${ref.name}.`) && entry !== lock);
  if (leftover !== undefined) {
    throw new Error(`${id} has ${leftover} beside it, which an interrupted write left; restore or remove it first.`);
  }
};

const holdingLock = (folder: string, id: string, work: () => void): void => {
  mkdirSync(dirname(folder), { recursive: true });
  const lock = `${folder}${LOCK_SUFFIX}`;
  let handle: number;
  try {
    handle = openSync(lock, "wx");
  } catch {
    throw new Error(`${id} is locked by ${lock}: another write of it is under way, or one was interrupted and left the lock.`);
  }
  try {
    work();
  } finally {
    closeSync(handle);
    rmSync(lock, { force: true });
  }
};

const checkOwner = (folder: string, id: string, marks: CaseMarks): void => {
  if (!existsSync(folder)) {
    return;
  }
  const marksFile = join(folder, MARKS_FILE);
  if (!existsSync(marksFile)) {
    throw new Error(`${id} would replace a folder that holds no ${MARKS_FILE}, so it is no case to replace.`);
  }
  const held = (parseCorpusJson(readCorpusText(marksFile), marksFile) as Partial<CaseMarks>).recordedFrom;
  if (!sameSource(held, marks.recordedFrom)) {
    const owner = held ? `${held.file} > ${held.test}` : "no test";
    throw new Error(`${id} is already the case of ${owner}, so another source cannot replace it.`);
  }
};

const checkNoLinks = (corpusRoot: string, ref: CaseRef, id: string): void => {
  const cases = join(corpusRoot, CASES_FOLDER);
  for (const path of [cases, join(cases, ref.area), caseFolder(corpusRoot, ref)]) {
    if (existsSync(path) && lstatSync(path).isSymbolicLink()) {
      throw new Error(`${id} would be written through ${path}, which is a link, so the write could land outside the corpus.`);
    }
  }
};

export const writeCaseFiles = (corpusRoot: string, ref: CaseRef, files: Files): void => {
  const written = parseCase(ref, files);
  const folder = caseFolder(corpusRoot, ref);
  const id = caseIdOf(ref);
  checkNoLinks(corpusRoot, ref, id);
  holdingLock(folder, id, () => publish(folder, ref, id, written.marks, files));
};

const publish = (folder: string, ref: CaseRef, id: string, marks: CaseMarks, files: Files): void => {
  checkLeftovers(folder, ref, id);
  checkOwner(folder, id, marks);
  const token = randomUUID();
  const staged = `${folder}.writing-${token}`;
  try {
    for (const [path, text] of files) {
      const file = join(staged, ...path.split("/"));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
  } catch (error) {
    rmSync(staged, { recursive: true, force: true });
    throw error;
  }
  const replaced = `${folder}.replaced-${token}`;
  try {
    if (existsSync(folder)) {
      renameSync(folder, replaced);
    }
    renameSync(staged, folder);
  } catch (error) {
    const left = [folder, staged, replaced].filter((path) => existsSync(path)).join(", ");
    throw new Error(
      `${id} could not be moved into place, and what is left is ${left || "nothing"}; check which copy is whole, move it to ${folder} and remove the rest by hand.`,
      { cause: error },
    );
  }
  rmSync(replaced, { recursive: true, force: true });
};

export const writeCase = (corpusRoot: string, corpusCase: CorpusCase): void =>
  writeCaseFiles(corpusRoot, corpusCase, caseFilesOf(corpusCase));

export const readExemptions = (corpusRoot: string): Map<string, Exemption> => {
  const folder = join(corpusRoot, EXEMPTIONS_FOLDER);
  const exemptions = new Map<string, Exemption>();
  if (!existsSync(folder)) {
    return exemptions;
  }
  const cases = new Set(listCases(corpusRoot).map(caseIdOf));
  for (const file of readdirSync(folder).sort()) {
    if (!file.endsWith(EXEMPTIONS_EXTENSION)) {
      continue;
    }
    const area = file.slice(0, -EXEMPTIONS_EXTENSION.length);
    const where = `${EXEMPTIONS_FOLDER}/${file}`;
    checkName("area of an exemption list", area);
    linesOf(readCorpusText(join(folder, file), where), where).forEach((line, index) => {
      const lineWhere = `${where} line ${index + 1}`;
      const exemption = checkedExemption(parseCorpusJson(line, lineWhere), lineWhere);
      const id = caseIdOf({ area, name: exemption.case });
      if (exemptions.has(id)) {
        throw new Error(`${lineWhere} exempts ${id}, and an earlier line already does.`);
      }
      if (!cases.has(id)) {
        throw new Error(`${lineWhere} exempts ${id}, and the corpus holds no such case.`);
      }
      exemptions.set(id, exemption);
    });
  }
  return exemptions;
};
