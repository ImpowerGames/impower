import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  MAIN_FILE,
  PORTABLE_PATH_PART,
  STORY_FIELDS,
  TOP_LEVEL_POSITION,
  caseIdOf,
  type CaseMarks,
  type CorpusCase,
  type DepsRecord,
  type Exemption,
  type Files,
  type SkippedValueRecord,
  type Step,
  type StepRecord,
  type UnrecordedTest,
  type VmTie,
} from "./caseFormat";
import { checkedExemption, checkedMarks, checkedRecord, checkedSteps, checkedUnrecorded, checkedVmTie } from "./caseSchema";
import { checkCorpusText, parseCorpusJson, readCorpusText } from "./corpusText";

const CASES_FOLDER = "cases";
const AREA_EXTENSION = ".jsonl";
const EXEMPTIONS_FOLDER = "exemptions";
const EXEMPTIONS_EXTENSION = ".jsonl";
const UNRECORDED_FILE = "unrecorded.jsonl";
const VM_TIES_FILE = "vm-ties.jsonl";

const CASE_LINE_START = '{"case":';
const FILE_LINE_START = '{"file":';

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

const POSITION_FIELDS = new Set(["site", "address", "at", "previous", "restsAfter", "declaration"]);

const POSITION_LIST_FIELDS = new Set(["decisions", "executed", "beatAddresses", "raised"]);

export interface CaseRef {
  readonly area: string;
  readonly name: string;
}

const areaFileOf = (area: string): string => `${CASES_FOLDER}/${area}${AREA_EXTENSION}`;

const areaPath = (corpusRoot: string, area: string): string => join(corpusRoot, CASES_FOLDER, `${area}${AREA_EXTENSION}`);

const byPath = <T>(entries: Iterable<[string, T]>): Map<string, T> =>
  new Map([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

const linkRefusal = (path: string): string => `${path} is a link, and the corpus holds only plain folders and files.`;

const refuseLink = (corpusRoot: string, path: string): void => {
  if (lstatSync(join(corpusRoot, ...path.split("/")), { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(linkRefusal(path));
  }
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
      throw new Error(`Step ${index + 1} of ${id} applies the edit ${step.edit}, and the case holds no edit of that name.`);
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

const checkSaves = (
  id: string,
  steps: readonly Step[],
  expected: readonly StepRecord[],
  stored: Files,
): void => {
  const written = new Map<string, boolean>();
  const loaded = new Set<string>();
  steps.forEach((step, index) => {
    if (step.op === "toSave" || step.op === "toSaveAt") {
      if (written.has(step.as)) {
        throw new Error(`Step ${index + 1} of ${id} names its save ${step.as}, and an earlier step took that name.`);
      }
      if (stored.has(step.as)) {
        throw new Error(`Step ${index + 1} of ${id} names its save ${step.as}, and the case stores a save of that name.`);
      }
      written.set(step.as, (expected[index] as { ok: boolean }).ok);
    } else if (step.op === "loadSave" || step.op === "loadSaveValues") {
      loaded.add(step.save);
      if (stored.has(step.save)) {
        return;
      }
      const saved = written.get(step.save);
      if (saved === undefined) {
        throw new Error(`Step ${index + 1} of ${id} loads the save ${step.save}, and no earlier step wrote it nor does the case store it.`);
      }
      if (!saved) {
        throw new Error(`Step ${index + 1} of ${id} loads the save ${step.save}, and the step that would have written it declined.`);
      }
    }
  });
  for (const name of stored.keys()) {
    if (!loaded.has(name)) {
      throw new Error(`${id} stores the save ${name}, and no step loads it.`);
    }
  }
};

const snapshotsIn = (step: Step): readonly string[] =>
  "snapshot" in step ? [step.snapshot] : step.op === "snapshotsSize" ? step.snapshots : [];

const checkNeeds = (index: number, id: string, needs: readonly string[], named: ReadonlySet<string>): void => {
  needs.forEach((need, at) => {
    const before = needs[at - 1];
    if (!named.has(need)) {
      throw new Error(`Record ${index + 1} of ${id} lists the snapshot ${need}, and no earlier record gave that name.`);
    }
    if (before !== undefined && !(before < need)) {
      throw new Error(`Record ${index + 1} of ${id} lists the snapshot ${need} after ${before}, and a record lists the snapshots one needs once each in the order of their names.`);
    }
  });
};

const checkSnapshots = (id: string, steps: readonly Step[], expected: readonly StepRecord[]): void => {
  const named = new Set<string>();
  const proposed = new Set<string>();
  const take = (index: number, name: string, fresh: string): void => {
    if (named.has(name)) {
      return;
    }
    if (name !== fresh) {
      throw new Error(`Step ${index + 1} of ${id} names a snapshot ${name}, which is neither the name the step gives nor one an earlier record gave.`);
    }
    named.add(name);
  };
  steps.forEach((step, index) => {
    const record = expected[index]!;
    if (step.op === "sibling") {
      named.clear();
    }
    if (step.op === "capture" || step.op === "captureBeat" || step.op === "history") {
      if (proposed.has(step.as)) {
        throw new Error(`Step ${index + 1} of ${id} names its snapshots ${step.as}, and an earlier step took that name.`);
      }
      proposed.add(step.as);
    }
    if ((step.op === "capture" || step.op === "captureBeat") && record.op === step.op) {
      take(index, record.snapshot, step.as);
    } else if (step.op === "history" && record.op === "history") {
      record.beats.forEach((beat, at) => take(index, beat.snapshot, `${step.as}-${at + 1}`));
    }
    const unnamed = snapshotsIn(step).find((name) => !named.has(name));
    if (unnamed !== undefined) {
      throw new Error(`Step ${index + 1} of ${id} names the snapshot ${unnamed}, and no earlier record gave that name.`);
    }
    if (record.op === "snapshotNeeds") {
      checkNeeds(index, id, record.needs ?? [], named);
    }
  });
};

const formsOf = (step: Step): string[] => {
  const changes =
    step.op === "applySaveValues" ? step.changes : step.op === "start" ? (step.preset?.values ?? []) : [];
  return [
    ...changes.flatMap((change) => ("form" in change ? [change.form] : [])),
    ...(step.op === "placeSavedKey" ? [step.form] : []),
  ];
};

const skippedOf = (record: StepRecord): readonly SkippedValueRecord[] =>
  record.op === "applySaveValues" || (record.op === "start" && "skipped" in record) ? record.skipped : [];

const checkForms = (id: string, steps: readonly Step[], expected: readonly StepRecord[]): void => {
  const found = new Map<string, boolean>();
  steps.forEach((step, index) => {
    const forms = formsOf(step);
    for (const form of forms) {
      if (found.get(form) !== true) {
        throw new Error(`Step ${index + 1} of ${id} names the form ${form}, and no earlier savedKey step found a key under that name.`);
      }
    }
    for (const skipped of skippedOf(expected[index]!)) {
      if ("form" in skipped && !forms.includes(skipped.form)) {
        throw new Error(`Record ${index + 1} of ${id} skips a change under the form ${skipped.form}, and step ${index + 1} makes no change under it.`);
      }
    }
    if (step.op === "savedKey") {
      if (found.has(step.as)) {
        throw new Error(`Step ${index + 1} of ${id} names its form ${step.as}, and an earlier step took that name.`);
      }
      found.set(step.as, (expected[index] as { found: boolean }).found);
    }
  });
};

const checkSaveValues = (id: string, expected: readonly StepRecord[]): void => {
  expected.forEach((record, index) => {
    if (record.op !== "saveValues") {
      return;
    }
    record.values.forEach((value, at) => {
      const before = record.values[at - 1];
      if (before && !(before.key < value.key)) {
        throw new Error(`Record ${index + 1} of ${id} lists the save value ${value.key} after ${before.key}, and a record lists save values once each in the order of their keys.`);
      }
    });
  });
};

const readSetsOf = (record: StepRecord): readonly (DepsRecord | null)[] =>
  record.op === "takeWriteSummary" || record.op === "takeChanges"
    ? [record]
    : record.op === "callTracked" || record.op === "textTracked"
      ? [record.ok ? record.reads : record.failure.kind === "raised" ? record.failure.reads : null]
      : [];

const checkSortedSets = (id: string, expected: readonly StepRecord[]): void => {
  const inOrder = (line: number, what: string, names: readonly string[]): void => {
    names.forEach((name, at) => {
      const before = names[at - 1];
      if (before !== undefined && !(before < name)) {
        throw new Error(`Record ${line} of ${id} lists the ${what} ${name} after ${before}, and a record lists them once each in UTF-16 code unit order.`);
      }
    });
  };
  expected.forEach((record, index) => {
    const line = index + 1;
    for (const set of readSetsOf(record)) {
      if (set) {
        inOrder(line, "global", set.globals);
        inOrder(line, "table", set.tables);
      }
    }
    if (record.op === "decisionCursors") {
      for (const cursors of [record.conditions, record.choices]) {
        cursors.forEach((cursor, at) => {
          const before = cursors[at - 1];
          if (before !== undefined && (before.site > cursor.site || (before.site === cursor.site && before.taken > cursor.taken))) {
            throw new Error(`Record ${line} of ${id} lists the cursor at ${cursor.site} after the one at ${before.site}, and a record sorts cursors by site in UTF-16 code unit order and then by taken.`);
          }
        });
      }
    }
  });
};

const checkStarts = (id: string, steps: readonly Step[], expected: readonly StepRecord[]): void => {
  steps.forEach((step, index) => {
    const record = expected[index]!;
    if (step.op !== "start" || record.op !== "start" || !record.ok) {
      return;
    }
    if ((step.preset !== undefined) !== "skipped" in record) {
      throw new Error(
        `Record ${index + 1} of ${id} ${step.preset ? "lacks" : "holds"} the diagnostics and skipped values of a start ${step.preset ? "with" : "without"} a preset.`,
      );
    }
  });
};

const decisionPositionsOf = (inside: unknown, found: Set<string>): void => {
  if (inside === null || typeof inside !== "object") {
    return;
  }
  for (const [key, value] of Object.entries(inside)) {
    if (STORY_FIELDS.has(key)) {
      continue;
    }
    if (key === "site" && typeof value === "string") {
      found.add(value);
    } else if (key === "raised" && Array.isArray(value)) {
      value.forEach((position) => typeof position === "string" && found.add(position));
    } else if (key === "choices" && Array.isArray(value)) {
      for (const choice of value) {
        for (const position of [choice?.address, choice?.site]) {
          if (typeof position === "string") {
            found.add(position);
          }
        }
      }
    } else {
      decisionPositionsOf(value, found);
    }
  }
};

const checkVerdicts = (id: string, steps: readonly Step[], expected: readonly StepRecord[]): void => {
  const recorded = new Set<string>();
  steps.forEach((step, index) => {
    if (step.op === "setDecisions" || step.op === "extendDecisions") {
      for (const verdict of step.verdicts) {
        for (const position of verdict.kind === "condition" ? [verdict.site] : [verdict.site, verdict.choice]) {
          if (!recorded.has(position)) {
            throw new Error(`Step ${index + 1} of ${id} names ${position} in a verdict, and no earlier record gave that position to a decision site, a menu's site or a choice.`);
          }
        }
      }
    }
    if (step.op === "setProgram") {
      recorded.clear();
    }
    decisionPositionsOf(expected[index], recorded);
  });
};

const checkThreads = (id: string, steps: readonly Step[]): void => {
  let listed = false;
  steps.forEach((step, index) => {
    const named =
      step.op === "frames" ||
      ((step.op === "variables" || step.op === "setVariable") && step.scope.kind === "frame");
    if (named && !listed) {
      throw new Error(`Step ${index + 1} of ${id} names a thread by its place in a threads record, and no threads step came before it.`);
    }
    listed ||= step.op === "threads";
  });
};

const refsOf = (inside: unknown, found: (readonly [string, string])[]): void => {
  if (inside === null || typeof inside !== "object") {
    return;
  }
  if (Array.isArray(inside)) {
    inside.forEach((entry) => refsOf(entry, found));
    return;
  }
  const ref = inside as { kind?: unknown; table?: unknown; function?: unknown; value?: unknown };
  if (ref.kind === "table" && typeof ref.table === "string") {
    found.push([ref.table, "table"]);
  } else if (ref.kind === "function" && typeof ref.function === "string") {
    found.push([ref.function, "function"]);
  } else if (ref.kind !== "value" && ref.kind !== "text") {
    Object.values(inside).forEach((value) => refsOf(value, found));
  }
};

const checkRefs = (id: string, steps: readonly Step[], expected: readonly StepRecord[]): void => {
  const named = new Map<string, string>();
  const stems = new Set<string>();
  const takes = new Set<string>();
  const digests = new Set<string>();
  const digestSteps = new Set<string>();
  steps.forEach((step, index) => {
    const record = expected[index]!;
    const passed = step.op === "callTracked" ? step.args : step.op === "textTracked" ? [step.value] : [];
    for (const argument of passed) {
      const name = argument.kind === "table" ? argument.table : argument.kind === "function" ? argument.function : null;
      if (name !== null && named.get(name) !== argument.kind) {
        throw new Error(`Step ${index + 1} of ${id} passes the ${argument.kind} ${name}, and no earlier record gave a ${argument.kind} that name.`);
      }
    }
    if (step.op === "sibling") {
      named.clear();
    }
    if (step.op === "defineOf" && "table" in step && named.get(step.table) !== "table") {
      throw new Error(`Step ${index + 1} of ${id} asks for the define of the table ${step.table}, and no earlier record gave a table that name.`);
    }
    if (step.op === "setEntry" && named.get(step.table) !== "table") {
      throw new Error(`Step ${index + 1} of ${id} writes the table ${step.table}, and no earlier record gave a table that name.`);
    }
    if (step.op === "takeChanges" && step.table !== undefined && record.op === "takeChanges") {
      if (named.has(step.table)) {
        throw new Error(`Step ${index + 1} of ${id} names a table ${step.table}, and an earlier record gave that name.`);
      }
      if (!record.tables.includes(step.table)) {
        throw new Error(`Step ${index + 1} of ${id} names a table ${step.table}, and its record does not list it.`);
      }
      named.set(step.table, "table");
    }
    for (const set of readSetsOf(record)) {
      for (const table of set?.tables ?? []) {
        if (named.get(table) !== "table") {
          throw new Error(`Record ${index + 1} of ${id} lists the table ${table}, and no earlier record gave a table that name.`);
        }
      }
    }
    if (step.op === "variables" || step.op === "callTracked") {
      if (stems.has(step.as)) {
        throw new Error(`Step ${index + 1} of ${id} names its tables and functions ${step.as}, and an earlier step took that name.`);
      }
      stems.add(step.as);
      const found: (readonly [string, string])[] = [];
      refsOf(record.op === "callTracked" && record.ok ? record.values : record.op === "variables" ? record.variables : [], found);
      let count = 0;
      for (const [name, kind] of found) {
        const earlier = named.get(name);
        if (earlier === kind) {
          continue;
        }
        const next = `${step.as}-${count + 1}`;
        if (earlier !== undefined || name !== next) {
          throw new Error(
            `Record ${index + 1} of ${id} names a ${kind} ${name}, which is neither ${next}, the next name step ${index + 1} gives, nor one an earlier record gave a ${kind}.`,
          );
        }
        count += 1;
        named.set(name, kind);
      }
    }
    if (step.op === "takeChanges") {
      if (takes.has(step.as)) {
        throw new Error(`Step ${index + 1} of ${id} names its set ${step.as}, and an earlier step took that name.`);
      }
      takes.add(step.as);
    } else if (step.op === "restoreChanges" && !takes.has(step.changes)) {
      throw new Error(`Step ${index + 1} of ${id} restores the set ${step.changes}, and no earlier takeChanges step took that name.`);
    } else if (step.op === "snapshotDigest" && record.op === "snapshotDigest") {
      if (digestSteps.has(step.as)) {
        throw new Error(`Step ${index + 1} of ${id} names its digest ${step.as}, and an earlier step took that name.`);
      }
      digestSteps.add(step.as);
      if (record.digest !== null && !digests.has(record.digest)) {
        if (record.digest !== step.as) {
          throw new Error(`Record ${index + 1} of ${id} names a digest ${record.digest}, which is neither the name step ${index + 1} gives nor one an earlier record gave.`);
        }
        digests.add(record.digest);
      }
    }
  });
};

const checkBreakpoints = (id: string, project: Files, steps: readonly Step[]): void => {
  steps.forEach((step, index) => {
    for (const position of step.op === "run" ? (step.options?.breakpoints ?? []) : []) {
      const file = position.slice(0, position.indexOf(":"));
      if (!project.has(file)) {
        throw new Error(`Step ${index + 1} of ${id} sets a breakpoint at ${position}, and the project holds no ${file}.`);
      }
    }
  });
};

const checkRunReports = (id: string, steps: readonly Step[], expected: readonly StepRecord[]): void => {
  steps.forEach((step, index) => {
    const record = expected[index]!;
    if (step.op !== "run" || record.op !== "run") {
      return;
    }
    const options = step.options ?? {};
    const asked: [field: "breaks" | "executed" | "instructionStarts" | "beatAddresses", asked: boolean][] = [
      ["breaks", options.breakpoints !== undefined || options.watches === "check"],
      ["executed", options.recordExecuted === true],
      ["instructionStarts", options.recordExecuted === true],
      ["beatAddresses", options.recordBeatAddresses === true],
    ];
    for (const [field, wanted] of asked) {
      if (wanted !== field in record) {
        throw new Error(`Record ${index + 1} of ${id} ${wanted ? "lacks" : "holds"} ${field}, which a run record holds exactly when its step asks for it.`);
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
      const placed =
        POSITION_FIELDS.has(key) && typeof value === "string"
          ? [value]
          : POSITION_LIST_FIELDS.has(key) && Array.isArray(value)
            ? value.filter((entry): entry is string => typeof entry === "string")
            : null;
      if (placed) {
        for (const position of placed.filter((entry) => entry !== TOP_LEVEL_POSITION)) {
          const file = position.slice(0, position.indexOf(":"));
          if (!project.has(file)) {
            throw new Error(`Record ${index + 1} of ${id} places ${key} at ${position}, and the project holds no ${file}.`);
          }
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
    checkSegments(path, () => {
      throw new Error(`${id} names a file ${path}, which is not a portable path.`);
    });
    const other = folded.get(path.toLowerCase());
    if (other !== undefined) {
      throw new Error(`${id} names the files ${other} and ${path}, which a file system that ignores case holds as one.`);
    }
    folded.set(path.toLowerCase(), path);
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
      throw new Error(`The marks of ${id} record the case from ${file}, which is not a path inside the repository.`);
    });
  }
};

type CaseLine =
  | { readonly kind: "case"; readonly name: string; readonly marks: unknown }
  | { readonly kind: "file"; readonly path: string; readonly text: string }
  | { readonly kind: "edit"; readonly edit: string; readonly path: string; readonly text: string }
  | { readonly kind: "save"; readonly save: string; readonly text: string }
  | { readonly kind: "step"; readonly step: unknown; readonly expected: unknown };

const LINE_KEYS: readonly (readonly [CaseLine["kind"], string])[] = [
  ["case", "case,marks"],
  ["file", "file,text"],
  ["edit", "edit,file,text"],
  ["save", "save,text"],
  ["step", "expected,step"],
];

const LINE_ORDER: readonly CaseLine["kind"][] = ["case", "file", "edit", "save", "step"];

const stringField = (value: Record<string, unknown>, key: string, where: string): string => {
  const field = value[key];
  if (typeof field !== "string") {
    throw new Error(`${where} holds a ${key} that is not a string.`);
  }
  return field;
};

const caseLineOf = (text: string, where: string): CaseLine => {
  const value = parseCorpusJson(text, where);
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${where} is not a JSON object.`);
  }
  const fields = value as Record<string, unknown>;
  const keys = Object.keys(fields).sort().join(",");
  const kind = LINE_KEYS.find(([, held]) => held === keys)?.[0];
  if (kind === undefined) {
    throw new Error(`${where} holds the keys ${keys}, and a line of an area holds a case, a file, an edit's file, a stored save or a step.`);
  }
  if (kind === "case" && !text.startsWith(CASE_LINE_START)) {
    throw new Error(`${where} begins a case and does not begin with ${CASE_LINE_START}.`);
  }
  switch (kind) {
    case "case":
      return { kind, name: stringField(fields, "case", where), marks: fields["marks"] };
    case "file":
      return { kind, path: stringField(fields, "file", where), text: stringField(fields, "text", where) };
    case "edit":
      return {
        kind,
        edit: stringField(fields, "edit", where),
        path: stringField(fields, "file", where),
        text: stringField(fields, "text", where),
      };
    case "save":
      return { kind, save: stringField(fields, "save", where), text: stringField(fields, "text", where) };
    case "step":
      return { kind, step: fields["step"], expected: fields["expected"] };
  }
};

const sortKeyOf = (line: CaseLine): readonly string[] =>
  line.kind === "file" ? [line.path] : line.kind === "edit" ? [line.edit, line.path] : line.kind === "save" ? [line.save] : [];

const before = (a: readonly string[], b: readonly string[]): boolean => {
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) {
      return a[index]! < b[index]!;
    }
  }
  return false;
};

interface NumberedLine {
  readonly line: number;
  readonly text: string;
}

const parseCaseLines = (area: string, lines: readonly NumberedLine[]): CorpusCase => {
  const fileWhere = areaFileOf(area);
  const whereOf = (line: number): string => `${fileWhere} line ${line}`;
  const [first, ...rest] = lines;
  const header = caseLineOf(first!.text, whereOf(first!.line));
  if (header.kind !== "case") {
    throw new Error(`${whereOf(first!.line)} is the first line of ${fileWhere}, and does not begin a case.`);
  }
  checkName("case name", header.name);
  const id = caseIdOf({ area, name: header.name });
  const project = new Map<string, string>();
  const edits = new Map<string, Map<string, string>>();
  const saves = new Map<string, string>();
  const rawSteps: unknown[] = [];
  const expected: StepRecord[] = [];
  let previous: CaseLine = header;
  for (const { line, text } of rest) {
    const where = whereOf(line);
    const entry = caseLineOf(text, where);
    if (entry.kind === "case") {
      throw new Error(`${where} begins a case inside ${id}.`);
    }
    const order = LINE_ORDER.indexOf(entry.kind) - LINE_ORDER.indexOf(previous.kind);
    if (order < 0 || (order === 0 && entry.kind !== "step" && !before(sortKeyOf(previous), sortKeyOf(entry)))) {
      throw new Error(
        `${where} is out of place in ${id}, which lists its files by path, then its edits' files by edit and path, then its stored saves by name, then its steps, each once.`,
      );
    }
    previous = entry;
    switch (entry.kind) {
      case "file":
        checkCorpusText(entry.text, `${id}/${entry.path}`);
        project.set(entry.path, entry.text);
        break;
      case "edit":
        checkName("edit", entry.edit);
        checkCorpusText(entry.text, `${id} edit ${entry.edit}/${entry.path}`);
        if (!edits.has(entry.edit)) {
          edits.set(entry.edit, new Map());
        }
        edits.get(entry.edit)!.set(entry.path, entry.text);
        break;
      case "save":
        checkName("stored save", entry.save);
        checkCorpusText(entry.text, `${id} save ${entry.save}`);
        saves.set(entry.save, entry.text);
        break;
      case "step":
        rawSteps.push(entry.step);
        expected.push(checkedRecord(entry.expected, `Record ${rawSteps.length} of ${id} (${where})`));
        break;
    }
  }
  checkPaths(id, project);
  if (!project.has(MAIN_FILE)) {
    throw new Error(`${id} holds no ${MAIN_FILE}, the script its story is compiled from.`);
  }
  const marks = checkedMarks(header.marks, `The marks of ${id}`);
  if (marks.area !== area) {
    throw new Error(`The marks of ${id} mark the case as area ${marks.area}, and it is filed under ${area}.`);
  }
  checkRecordedFrom(id, marks);
  const steps = checkedSteps(rawSteps, `The steps of ${id}`);
  expected.forEach((record, index) => {
    if (record.op !== steps[index]!.op) {
      throw new Error(`Record ${index + 1} of ${id} is the record of ${record.op}, and step ${index + 1} is ${steps[index]!.op}.`);
    }
  });
  checkEdits(id, steps, project, edits);
  checkSaves(id, steps, expected, saves);
  checkSnapshots(id, steps, expected);
  checkForms(id, steps, expected);
  checkSaveValues(id, expected);
  checkSortedSets(id, expected);
  checkStarts(id, steps, expected);
  checkVerdicts(id, steps, expected);
  checkThreads(id, steps);
  checkRefs(id, steps, expected);
  checkBreakpoints(id, project, steps);
  checkRunReports(id, steps, expected);
  checkPositions(id, project, expected);
  return {
    area,
    name: header.name,
    marks,
    project,
    edits,
    ...(saves.size > 0 ? { saves } : {}),
    steps,
    expected,
  };
};

interface CaseBlock {
  readonly name: string;
  readonly lines: readonly NumberedLine[];
}

const blocksOf = (area: string, text: string): CaseBlock[] => {
  checkName("area", area);
  const fileWhere = areaFileOf(area);
  const blocks: { name: string; lines: NumberedLine[] }[] = [];
  linesOf(text, fileWhere).forEach((lineText, index) => {
    const line = { line: index + 1, text: lineText };
    if (lineText.startsWith(CASE_LINE_START)) {
      const where = `${fileWhere} line ${line.line}`;
      const header = caseLineOf(lineText, where);
      const name = header.kind === "case" ? header.name : "";
      const last = blocks.at(-1);
      if (last && !(last.name < name)) {
        throw new Error(`${where} begins the case ${name} after ${last.name}, and an area lists its cases once each in the order of their names.`);
      }
      blocks.push({ name, lines: [line] });
    } else if (blocks.length === 0) {
      throw new Error(`${fileWhere} line ${line.line} comes before the first case of ${fileWhere}.`);
    } else {
      blocks.at(-1)!.lines.push(line);
    }
  });
  return blocks;
};

const textOfBlocks = (blocks: readonly { readonly lines: readonly NumberedLine[] }[]): string =>
  blocks.map((block) => block.lines.map((line) => `${line.text}\n`).join("")).join("");

export const parseArea = (area: string, text: string): CorpusCase[] =>
  blocksOf(area, text).map((block) => parseCaseLines(area, block.lines));

export const caseLinesOf = (corpusCase: CorpusCase): string[] => {
  if (corpusCase.expected.length !== corpusCase.steps.length) {
    throw new Error(
      `${caseIdOf(corpusCase)} holds ${corpusCase.steps.length} steps and ${corpusCase.expected.length} expected records, and a case holds one record for each step.`,
    );
  }
  return [
    JSON.stringify({ case: corpusCase.name, marks: corpusCase.marks }),
    ...[...byPath(corpusCase.project)].map(([path, text]) => JSON.stringify({ file: path, text })),
    ...[...byPath(corpusCase.edits)].flatMap(([edit, files]) =>
      [...byPath(files)].map(([path, text]) => JSON.stringify({ edit, file: path, text })),
    ),
    ...[...byPath(corpusCase.saves ?? [])].map(([save, text]) => JSON.stringify({ save, text })),
    ...corpusCase.steps.map((step, index) => JSON.stringify({ step, expected: corpusCase.expected[index] })),
  ];
};

export const readBack = (corpusCase: CorpusCase): CorpusCase => {
  const read = parseArea(corpusCase.area, `${caseLinesOf(corpusCase).join("\n")}\n`);
  if (read.length !== 1) {
    throw new Error(`${caseIdOf(corpusCase)} writes ${read.length} cases.`);
  }
  return read[0]!;
};

export const listAreas = (corpusRoot: string): string[] => {
  refuseLink(corpusRoot, CASES_FOLDER);
  const folder = join(corpusRoot, CASES_FOLDER);
  if (!existsSync(folder)) {
    return [];
  }
  return readdirSync(folder, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((entry) => {
      const path = `${CASES_FOLDER}/${entry.name}`;
      if (entry.isSymbolicLink()) {
        throw new Error(linkRefusal(path));
      }
      if (!entry.isFile() || !entry.name.endsWith(AREA_EXTENSION)) {
        throw new Error(`${path} is not an area's file, and ${CASES_FOLDER}/ holds one file <area>${AREA_EXTENSION} for each area and nothing else.`);
      }
      const area = entry.name.slice(0, -AREA_EXTENSION.length);
      checkName("area", area);
      return area;
    });
};

const readAreaText = (corpusRoot: string, area: string): string | null => {
  checkName("area", area);
  refuseLink(corpusRoot, CASES_FOLDER);
  refuseLink(corpusRoot, areaFileOf(area));
  const file = areaPath(corpusRoot, area);
  return existsSync(file) ? readCorpusText(file, areaFileOf(area)) : null;
};

export const readArea = (corpusRoot: string, area: string): CorpusCase[] => {
  const text = readAreaText(corpusRoot, area);
  return text === null ? [] : parseArea(area, text);
};

export const readAreaMarks = (corpusRoot: string, area: string): Map<string, CaseMarks> => {
  const text = readAreaText(corpusRoot, area);
  const marks = new Map<string, CaseMarks>();
  for (const block of text === null ? [] : blocksOf(area, text)) {
    const { line, text: header } = block.lines[0]!;
    const where = `${areaFileOf(area)} line ${line}`;
    const parsed = caseLineOf(header, where) as Extract<CaseLine, { kind: "case" }>;
    marks.set(block.name, checkedMarks(parsed.marks, where));
  }
  return marks;
};

export const readAreaProjects = (corpusRoot: string, area: string): Files[] => {
  const text = readAreaText(corpusRoot, area);
  return (text === null ? [] : blocksOf(area, text)).map(
    ({ lines }) =>
      new Map(
        lines
          .filter((line) => line.text.startsWith(FILE_LINE_START))
          .map(({ line, text: written }) => {
            const file = caseLineOf(written, `${areaFileOf(area)} line ${line}`) as Extract<CaseLine, { kind: "file" }>;
            return [file.path, file.text];
          }),
      ),
  );
};

export const listCases = (corpusRoot: string): CaseRef[] =>
  listAreas(corpusRoot).flatMap((area) => [...readAreaMarks(corpusRoot, area).keys()].map((name) => ({ area, name })));

export const readCase = (corpusRoot: string, ref: CaseRef): CorpusCase => {
  const text = readAreaText(corpusRoot, ref.area);
  const block = text === null ? undefined : blocksOf(ref.area, text).find((candidate) => candidate.name === ref.name);
  if (!block) {
    throw new Error(`The corpus holds no case ${caseIdOf(ref)}.`);
  }
  return parseCaseLines(ref.area, block.lines);
};

export const corpusScripts = (corpusRoot: string): { path: string; text: string }[] =>
  listAreas(corpusRoot).flatMap((area) =>
    readArea(corpusRoot, area).flatMap((corpusCase) => {
      const at = `${areaFileOf(area)} ${corpusCase.name}`;
      return [
        ...[...byPath(corpusCase.project)].map(([path, text]) => ({ path: `${at}/${path}`, text })),
        ...[...byPath(corpusCase.edits)].flatMap(([edit, files]) =>
          [...byPath(files)].map(([path, text]) => ({ path: `${at}/edits/${edit}/${path}`, text })),
        ),
      ].filter((script) => script.path.endsWith(".sd"));
    }),
  );

export const caseExists = (corpusRoot: string, ref: CaseRef): boolean =>
  readAreaMarks(corpusRoot, ref.area).has(ref.name);

export const casesRecordedFrom = (corpusRoot: string, area: string, file: string): Map<string, string[]> => {
  const held = new Map<string, string[]>();
  for (const [name, marks] of readAreaMarks(corpusRoot, area)) {
    const recordedFrom = marks.recordedFrom;
    if (recordedFrom?.file === file) {
      held.set(recordedFrom.test, [...(held.get(recordedFrom.test) ?? []), caseIdOf({ area, name })]);
    }
  }
  return held;
};

export const caseExistsMessage = (ref: CaseRef): string =>
  `${caseIdOf(ref)} is already in ${areaFileOf(ref.area)}; delete its lines to write the case again.`;

export class CaseExistsError extends Error {
  override readonly name = "CaseExistsError";
}

const writeAreaText = (corpusRoot: string, area: string, text: string): void => {
  refuseLink(corpusRoot, CASES_FOLDER);
  refuseLink(corpusRoot, areaFileOf(area));
  const file = areaPath(corpusRoot, area);
  if (text === "") {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(join(corpusRoot, CASES_FOLDER), { recursive: true });
  const scratch = `${file}.${process.pid}.writing`;
  writeFileSync(scratch, text);
  renameSync(scratch, file);
};

export const writeCase = (corpusRoot: string, corpusCase: CorpusCase): void => {
  readBack(corpusCase);
  const lines = caseLinesOf(corpusCase);
  const blocks = blocksOf(corpusCase.area, readAreaText(corpusRoot, corpusCase.area) ?? "");
  if (blocks.some((block) => block.name === corpusCase.name)) {
    throw new CaseExistsError(caseExistsMessage(corpusCase));
  }
  const added = { name: corpusCase.name, lines: lines.map((text, index) => ({ line: index + 1, text })) };
  const at = blocks.findIndex((block) => corpusCase.name < block.name);
  blocks.splice(at === -1 ? blocks.length : at, 0, added);
  writeAreaText(corpusRoot, corpusCase.area, textOfBlocks(blocks));
};

export const deleteCase = (corpusRoot: string, ref: CaseRef): void => {
  const blocks = blocksOf(ref.area, readAreaText(corpusRoot, ref.area) ?? "");
  const kept = blocks.filter((block) => block.name !== ref.name);
  if (kept.length === blocks.length) {
    throw new Error(`The corpus holds no case ${caseIdOf(ref)}.`);
  }
  writeAreaText(corpusRoot, ref.area, textOfBlocks(kept));
};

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

export const readVmTies = (corpusRoot: string): VmTie[] => {
  let last = "";
  return linesOf(readCorpusText(join(corpusRoot, VM_TIES_FILE), VM_TIES_FILE), VM_TIES_FILE).map((line, index) => {
    const where = `${VM_TIES_FILE} line ${index + 1}`;
    const tie = checkedVmTie(parseCorpusJson(line, where), where);
    if (tie.file <= last) {
      throw new Error(`${where} lists ${tie.file} after ${last}, and each file is listed once, in order.`);
    }
    last = tie.file;
    return tie;
  });
};
