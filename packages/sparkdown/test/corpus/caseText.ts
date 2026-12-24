import { parseArea, type CaseRef } from "./caseFiles";
import type { CorpusCase } from "./caseFormat";

export type CaseFileLine =
  | { readonly file: string; readonly text: string }
  | { readonly edit: string; readonly file: string; readonly text: string }
  | { readonly save: string; readonly text: string };

export interface CaseTextOptions {
  readonly main?: string | null;
  readonly marks?: object;
}

const rankOf = (line: CaseFileLine): string =>
  "edit" in line ? `1 ${line.edit} ${line.file}` : "save" in line ? `2 ${line.save}` : `0 ${line.file}`;

export const caseLines = (
  ref: CaseRef,
  steps: readonly object[],
  records: readonly object[],
  more: readonly CaseFileLine[] = [],
  options: CaseTextOptions = {},
): string[] => {
  const main = options.main === undefined ? "scene start\nend\n" : options.main;
  const files = [...(main === null ? [] : [{ file: "main.sd", text: main }]), ...more].sort((a, b) =>
    rankOf(a) < rankOf(b) ? -1 : rankOf(a) > rankOf(b) ? 1 : 0,
  );
  return [
    JSON.stringify({ case: ref.name, marks: options.marks ?? { area: ref.area, layer: "story" } }),
    ...files.map((line) => JSON.stringify(line)),
    ...steps.map((step, index) => JSON.stringify({ step, expected: records[index] })),
  ];
};

export const caseText = (...args: Parameters<typeof caseLines>): string => `${caseLines(...args).join("\n")}\n`;

export const parseOneCase = (ref: CaseRef, text: string): CorpusCase => {
  const read = parseArea(ref.area, text);
  if (read.length !== 1) {
    throw new Error(`The text holds ${read.length} cases.`);
  }
  return read[0]!;
};
