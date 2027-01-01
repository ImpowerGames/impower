import type { LuauVm } from "../officialLuauVm";
import { indented, type Keyword } from "./alternators";

export interface Fragment {
  readonly above?: readonly string[];
  readonly scene?: readonly string[];
  readonly answer?: string;
  readonly text?: string;
  readonly option?: string;
}

export interface AnsweredCase {
  readonly name: string;
  write(index: number): Fragment;
  answer(luau: LuauVm): string;
}

export interface AnsweredBatch {
  readonly name: string;
  readonly keyword: Keyword;
  readonly place: string;
  readonly cases: readonly AnsweredCase[];
}

export interface Shown {
  readonly output: string;
  readonly options: readonly string[];
}

const TOP: readonly [name: string, declaration: string][] = [
  ["item", "define item { sharpness = 1 }"],
  ["x", "store x = 5"],
  ["five", "store five = 5"],
  ["single", "store single = 1"],
  ["called", "function called() return 5 end"],
  ["fived", "function fived() return 5 end"],
  ["singled", "function singled() return 1 end"],
  ["keep", "function keep(v) return v end"],
];

export const declarationsFor = (lines: readonly string[]): string[] => {
  const text = lines.join("\n");
  return TOP.filter(([name]) => new RegExp(`\\b${name}\\b`).test(text)).map(([, declaration]) => declaration);
};

const scriptOf = (fragments: readonly Fragment[]): string => {
  const answers = fragments.flatMap(({ answer }) => answer ?? []);
  const options = fragments.flatMap(({ option }, i) => (option === undefined ? [] : [`  + V${i} ${option}.`]));
  const lines = [
    ...fragments.flatMap(({ above }) => above ?? []),
    "scene start",
    ...indented(fragments.flatMap(({ scene }) => scene ?? [])),
    ...fragments.flatMap(({ text }, i) => (text === undefined ? [] : [`  V${i} ${text}.`])),
    ...(answers.length > 0 ? [`  Answers ${answers.map((answer) => `{${answer}}`).join("; ")}`] : []),
    ...(options.length > 0 ? ["  choose", ...indented(options), "  end"] : []),
    "end",
    "scene away",
    "  Away.",
    "end",
    "",
  ];
  return [...declarationsFor(lines), ...lines].join("\n");
};

const answersIn = (fragments: readonly Fragment[], { output, options }: Shown): string[] => {
  const shown = new Map<number, string>();
  const answering = fragments.flatMap(({ answer }, i) => (answer === undefined ? [] : [i]));
  for (const part of output.split(/^(?=V\d+\b|Answers )/m)) {
    const [, answers] = /^Answers (.*)\n$/.exec(part) ?? [];
    const [, index, answer] = /^V(\d+) (.*)\.\n$/.exec(part) ?? [];
    if (answers !== undefined) {
      answers.split("; ").forEach((text, at) => shown.set(answering[at]!, text));
    } else if (index !== undefined) {
      shown.set(Number(index), answer!);
    } else if (part !== "") {
      shown.set(Number(/^V(\d+)/.exec(part)?.[1] ?? 0), JSON.stringify(part));
    }
  }
  for (const text of options) {
    const [, index, answer] = /^V(\d+) (.*)\.$/.exec(text) ?? [];
    shown.set(Number(index ?? 0), answer ?? JSON.stringify(text));
  }
  return fragments.map((_fragment, i) => shown.get(i) ?? "nothing");
};

export const answeredStory = (cases: readonly AnsweredCase[]): { script: string; read(shown: Shown): string[] } => {
  const fragments = cases.map((answered, i) => answered.write(i));
  return {
    script: scriptOf(fragments),
    read: (shown) => answersIn(fragments, shown).map((answer, i) => `${cases[i]!.name} => ${answer}`),
  };
};

export const answersOf = (cases: readonly AnsweredCase[], luau: LuauVm): string[] => cases.map((answered) => `${answered.name} => ${answered.answer(luau)}`);

export const inLuau = (luau: LuauVm, body: readonly string[], shown: string): string => {
  const { prints, error } = luau(["local function keep(v) return v end", "local function f()", ...body, "end", "local v = f()", `print(${shown})`].join("\n"));
  return error ?? prints[0]!;
};
