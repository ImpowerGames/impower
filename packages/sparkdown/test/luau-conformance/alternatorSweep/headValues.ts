import { indented } from "./alternators";
import { ONE_LINE, SEVERAL_LINES, storyScript, type Form, type StoryBatch } from "./storySweep";
import { answeredStory, type AnsweredBatch, type Fragment } from "./sweep";

type Conditional = "match" | "plural";

interface HeadValue {
  readonly name: string;
  readonly value: string;
  readonly chosen: "yes" | "no";
}

const VALUES: Readonly<Record<Conditional, readonly HeadValue[]>> = {
  match: [
    { name: "a name", value: "five", chosen: "yes" },
    { name: "a number", value: "5", chosen: "yes" },
    { name: "a string", value: '"go"', chosen: "yes" },
    { name: "a call", value: "fived()", chosen: "yes" },
    { name: "a function value", value: "function() return 5 end", chosen: "no" },
  ],
  plural: [
    { name: "a name", value: "single", chosen: "yes" },
    { name: "a number", value: "1", chosen: "yes" },
    { name: "a string", value: '"1"', chosen: "yes" },
    { name: "a call", value: "singled()", chosen: "yes" },
  ],
};

const bracketed = (value: string) => `(${value})`;
const bare = (value: string) => value;

const armsFor = (keyword: Conditional, yes: string, no: string): string[] =>
  keyword === "match" ? [`5 => ${yes}`, `"go" => ${yes}`, `other => ${no}`] : [`one => ${yes}`, `other => ${no}`];

const headed = (keyword: Conditional, value: string) => `${keyword}${value.startsWith("(") ? "" : " "}${value}`;
const oneLineOf = (keyword: Conditional, value: string, yes: string, no: string) => `${headed(keyword, value)} | ${armsFor(keyword, yes, no).join(" | ")} end`;

type Write = (keyword: Conditional, value: string, index: number) => Fragment;

const returning = (body: (keyword: Conditional, value: string) => readonly string[]): Write => (keyword, value, index) => ({
  above: [`function f${index}()`, ...indented(body(keyword, value)), "end"],
  answer: `f${index}()`,
});

const PLACES: readonly [name: string, write: Write][] = [
  ["a returned", returning((keyword, value) => [`return ${oneLineOf(keyword, value, '"yes"', '"no"')}`])],
  ["a function's `local`", returning((keyword, value) => [`local v = ${oneLineOf(keyword, value, '"yes"', '"no"')}`, "return v"])],
  ["a statement's", returning((keyword, value) => ["local r = nil", oneLineOf(keyword, value, 'r = "yes"', 'r = "no"'), "return r"])],
  [
    "a statement's, its arms below it,",
    returning((keyword, value) => ["local r = nil", headed(keyword, value), ...indented(armsFor(keyword, 'r = "yes"', 'r = "no"').map((arm) => `| ${arm}`)), "end", "return r"]),
  ],
  ["an `& local`'s", (keyword, value, index) => ({ scene: [`& local v${index} = ${oneLineOf(keyword, value, '"yes"', '"no"')}`], answer: `v${index}` })],
  ["a braced", (keyword, value) => ({ text: `{${oneLineOf(keyword, value, '"yes"', '"no"')}}` })],
  ["a choice's", (keyword, value) => ({ option: `{${oneLineOf(keyword, value, '"yes"', '"no"')}}` })],
];

const CONDITIONALS: readonly Conditional[] = ["match", "plural"];

const answered = (spelled: (value: string) => string, spelling: string): AnsweredBatch[] =>
  CONDITIONALS.flatMap((keyword) =>
    PLACES.map(([place, write]): AnsweredBatch => ({
      name: `the value of ${place} \`${keyword}\`, ${spelling}`,
      keyword,
      place: `the value of ${place} \`${keyword}\``,
      cases: VALUES[keyword].map(({ name, value, chosen }) => ({ name, write: (index) => write(keyword, spelled(value), index), answer: () => chosen })),
    })),
  );

const storyLines = (form: Form, keyword: Conditional, value: string): string[] =>
  form === ONE_LINE ? [oneLineOf(keyword, value, "yes", "no")] : [headed(keyword, value), ...indented(armsFor(keyword, "yes", "no").map((arm) => `| ${arm}`)), "end"];

const storied = (spelled: (value: string) => string, spelling: string): StoryBatch[] =>
  CONDITIONALS.flatMap((keyword) =>
    [SEVERAL_LINES, ONE_LINE].map((form: Form): StoryBatch => ({
      name: `the value of a \`${keyword}\`, ${form.name}, ${spelling}`,
      keyword,
      place: `the value of a \`${keyword}\`, ${form.name}`,
      cases: VALUES[keyword].map(({ name, value, chosen }) => ({
        name,
        lines: storyLines(form, keyword, spelled(value)),
        transcript: [chosen, "After 0."],
        errors: form.errorsUnder(keyword),
      })),
    })),
  );

const IN_BRACKETS = "in parentheses";
const WITHOUT = "without them";

export const HEAD_CONTROLS = { answered: answered(bracketed, IN_BRACKETS), storied: storied(bracketed, IN_BRACKETS) };
export const HEAD_BATCHES = { answered: answered(bare, WITHOUT), storied: storied(bare, WITHOUT) };

const FUNCTION_VALUE = { name: "a function value", value: "function() return 1 end" };

export interface SpelledCase {
  readonly name: string;
  readonly keyword: Conditional;
  readonly place: string;
  readonly script: string;
  readonly inBrackets: string;
}

export const HEAD_RAISING: readonly SpelledCase[] = [
  ...PLACES.map(([place, write]) => ({
    place: `the value of ${place} \`plural\``,
    scriptOf: (value: string) => answeredStory([{ name: place, write: (index) => write("plural", value, index), answer: () => "" }]).script,
  })),
  ...[SEVERAL_LINES, ONE_LINE].map((form) => ({
    place: `the value of a \`plural\`, ${form.name}`,
    scriptOf: (value: string) => storyScript([{ name: value, lines: storyLines(form, "plural", value), transcript: [], errors: [] }]),
  })),
].map(({ place, scriptOf }) => ({
  name: FUNCTION_VALUE.name,
  keyword: "plural",
  place,
  script: scriptOf(FUNCTION_VALUE.value),
  inBrackets: scriptOf(bracketed(FUNCTION_VALUE.value)),
}));
