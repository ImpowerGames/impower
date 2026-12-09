import { existsSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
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
  type UnrecordedTest,
} from "./caseFormat";
import { checkedExemption, checkedMarks, checkedRecord, checkedSteps, checkedUnrecorded } from "./caseSchema";
import { checkCorpusText, parseCorpusJson, readCorpusText } from "./corpusText";

const CASES_FOLDER = "cases";
const EXEMPTIONS_FOLDER = "exemptions";
const EXEMPTIONS_EXTENSION = ".jsonl";
const UNRECORDED_FILE = "unrecorded.jsonl";

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;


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

const linkRefusal = (path: string): string => `${path} is a link, and the corpus holds only plain folders.`;

const refuseLink = (corpusRoot: string, path: string): void => {
  if (lstatSync(join(corpusRoot, ...path.split("/")), { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(linkRefusal(path));
  }
};

const refuseLinksTo = (corpusRoot: string, ref: CaseRef, depth: 2 | 3): void => {
  [CASES_FOLDER, `${CASES_FOLDER}/${ref.area}`, `${CASES_FOLDER}/${ref.area}/${ref.name}`]
    .slice(0, depth)
    .forEach((path) => refuseLink(corpusRoot, path));
};

const foldersIn = (corpusRoot: string, path: string): string[] => {
  const folder = join(corpusRoot, ...path.split("/"));
  if (!existsSync(folder)) {
    return [];
  }
  const entries = readdirSync(folder, { withFileTypes: true });
  const link = entries.find((entry) => entry.isSymbolicLink());
  if (link) {
    throw new Error(linkRefusal(`${path}/${link.name}`));
  }
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
};

const filesUnder = (folder: string, id: string): Map<string, string> => {
  const files: [string, string][] = [];
  const walk = (inside: string, prefix: string) => {
    const entries = readdirSync(inside, { withFileTypes: true });
    if (entries.length === 0 && prefix !== "") {
      throw new Error(`${id}/${prefix.slice(0, -1)} is an empty folder, and a case holds none.`);
    }
    for (const entry of entries) {
      const path = `${prefix}${entry.name}`;
      if (entry.isSymbolicLink()) {
        throw new Error(linkRefusal(`${CASES_FOLDER}/${id}/${path}`));
      }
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

export const listCases = (corpusRoot: string): CaseRef[] => {
  refuseLink(corpusRoot, CASES_FOLDER);
  return foldersIn(corpusRoot, CASES_FOLDER).flatMap((area) =>
    foldersIn(corpusRoot, `${CASES_FOLDER}/${area}`).map((name) => ({ area, name })),
  );
};

export const readCase = (corpusRoot: string, ref: CaseRef): CorpusCase => {
  refuseLinksTo(corpusRoot, ref, 3);
  return parseCase(ref, filesUnder(caseFolder(corpusRoot, ref), caseIdOf(ref)));
};

export const readCaseMarks = (corpusRoot: string, ref: CaseRef): CaseMarks => {
  refuseLinksTo(corpusRoot, ref, 3);
  const where = `${caseIdOf(ref)}/${MARKS_FILE}`;
  return checkedMarks(parseCorpusJson(readCorpusText(join(caseFolder(corpusRoot, ref), MARKS_FILE), where), where), where);
};

export const casesRecordedFrom = (corpusRoot: string, area: string, file: string): Map<string, string[]> => {
  const held = new Map<string, string[]>();
  refuseLink(corpusRoot, CASES_FOLDER);
  refuseLink(corpusRoot, `${CASES_FOLDER}/${area}`);
  for (const name of foldersIn(corpusRoot, `${CASES_FOLDER}/${area}`)) {
    const ref = { area, name };
    const recordedFrom = readCaseMarks(corpusRoot, ref).recordedFrom;
    if (recordedFrom?.file === file) {
      held.set(recordedFrom.test, [...(held.get(recordedFrom.test) ?? []), caseIdOf(ref)]);
    }
  }
  return held;
};

export const caseExistsMessage = (corpusRoot: string, ref: CaseRef): string =>
  `${caseIdOf(ref)} already has ${caseFolder(corpusRoot, ref)}; delete that folder to write the case again.`;

export class CaseExistsError extends Error {
  override readonly name = "CaseExistsError";
}

export const writeCaseFiles = (corpusRoot: string, ref: CaseRef, files: Files): void => {
  parseCase(ref, files);
  refuseLinksTo(corpusRoot, ref, 2);
  const folder = caseFolder(corpusRoot, ref);
  mkdirSync(dirname(folder), { recursive: true });
  try {
    mkdirSync(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new CaseExistsError(caseExistsMessage(corpusRoot, ref));
    }
    throw error;
  }
  const marksLast = [...files].sort(([a], [b]) => Number(a === MARKS_FILE) - Number(b === MARKS_FILE));
  for (const [path, text] of marksLast) {
    const file = join(folder, ...path.split("/"));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text, { flag: "wx" });
  }
};

export const writeCase = (corpusRoot: string, corpusCase: CorpusCase): void =>
  writeCaseFiles(corpusRoot, corpusCase, caseFilesOf(corpusCase));

export const exemptionAdder = (corpusRoot: string, area: string, exemption: Exemption): (() => void) => {
  checkName("area of an exemption list", area);
  const line = JSON.stringify(checkedExemption(exemption, `the exemption of ${area}/${exemption.case}`));
  refuseLink(corpusRoot, EXEMPTIONS_FOLDER);
  const folder = join(corpusRoot, EXEMPTIONS_FOLDER);
  const file = join(folder, `${area}${EXEMPTIONS_EXTENSION}`);
  const where = `${EXEMPTIONS_FOLDER}/${area}${EXEMPTIONS_EXTENSION}`;
  refuseLink(corpusRoot, where);
  const lines = existsSync(file) ? linesOf(readCorpusText(file, where), where) : [];
  for (const existing of lines) {
    if (checkedExemption(parseCorpusJson(existing, where), where).case === exemption.case) {
      throw new Error(`${where} already exempts ${area}/${exemption.case}.`);
    }
  }
  return () => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, `${[...lines, line].join("\n")}\n`);
  };
};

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

export const readUnrecorded = (corpusRoot: string): UnrecordedTest[] => {
  const file = join(corpusRoot, UNRECORDED_FILE);
  if (!existsSync(file)) {
    return [];
  }
  const seen = new Set<string>();
  return linesOf(readCorpusText(file, UNRECORDED_FILE), UNRECORDED_FILE).map((line, index) => {
    const where = `${UNRECORDED_FILE} line ${index + 1}`;
    const entry = checkedUnrecorded(parseCorpusJson(line, where), where);
    const key = JSON.stringify([entry.file, entry.test ?? null]);
    if (seen.has(key)) {
      const what = entry.test === undefined ? `the whole of ${entry.file}` : `${entry.test} of ${entry.file}`;
      throw new Error(`${where} lists ${what}, and an earlier line already does.`);
    }
    seen.add(key);
    return entry;
  });
};
