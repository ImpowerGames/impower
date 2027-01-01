import { armsOf, headOf, indented, KEYWORDS, oneLine, otherArm, overLines, runsFullList, touching, type Keyword } from "./alternators";
import { isDeclaration, isText, KIND_GROUPS, needsLines, readAs, SHORT_KINDS, type CodeKind, type KindGroup } from "./codeKinds";
import { inLuau, type AnsweredBatch, type Fragment } from "./sweep";

interface CodePlace {
  readonly name: string;
  takes(kind: CodeKind): boolean;
  write(kind: CodeKind, keyword: Keyword, index: number): Fragment;
}

const spaced = (...parts: string[]) => parts.filter((part) => part !== "").join(" ");
const armOf = ({ body, value }: CodeKind) => spaced(body, value);
const assigning = ({ body, value, last = "" }: CodeKind, name: string) => spaced(body, `${name} = ${value}`, last);
const endsInValue = ({ last }: CodeKind) => last === undefined;

type Layout<T> = (keyword: Keyword, first: string, other: string) => T;
const eitherArm = <T>(layout: Layout<T>): Layout<T> => (keyword, first, other) => layout(keyword, first, otherArm(keyword, first, other));
const both = eitherArm(oneLine);
const bothTouching = eitherArm(touching);
const bothOverLines = eitherArm(overLines);

const inFunction = (
  name: string,
  write: (kind: CodeKind, keyword: Keyword) => string | readonly string[],
  takes: (kind: CodeKind) => boolean = endsInValue,
): CodePlace => ({
  name,
  takes,
  write: (kind, keyword, index) => ({
    above: [`function f${index}()`, ...indented([write(kind, keyword)].flat().flatMap((line) => line.split("\n"))), "end"],
    answer: readAs(kind, `f${index}()`),
  }),
});

const statement = (name: string, write: (run: string, keyword: Keyword) => string | readonly string[]): CodePlace =>
  inFunction(
    name,
    (kind, keyword) => ["local r = nil", ...[write(assigning(kind, "r"), keyword)].flat(), "return r"],
    () => true,
  );

const onLine = (kind: CodeKind) => !needsLines(kind) && !isDeclaration(kind);

const inScene = (
  name: string,
  write: (kind: CodeKind, keyword: Keyword, local: string) => string,
  takes: (kind: CodeKind) => boolean = (kind) => onLine(kind) && endsInValue(kind),
): CodePlace => ({
  name,
  takes,
  write: (kind, keyword, index) => ({
    scene: [`& local v${index} = nil`, write(kind, keyword, `v${index}`)],
    answer: readAs(kind, `v${index}`),
  }),
});

const inText = (name: string, as: "text" | "option", write: (arm: string, keyword: Keyword) => string): CodePlace => ({
  name,
  takes: (kind) => onLine(kind) && isText(kind) && endsInValue(kind),
  write: (kind, keyword) => ({ [as]: `{${write(armOf(kind), keyword)}}` }),
});

const readIn = ({ read }: CodeKind, alternator: string) => (read ? read(`(${alternator})`) : alternator);
const wantedFrom = ({ body, value, read }: CodeKind) => (read ? [body, `local wanted = ${value}`, `return ${read("wanted")}`] : [body, `return ${value}`]).filter((line) => line !== "");

const IF_HEADERS: readonly CodePlace[] = [
  {
    name: "an arm in a function's `if` header",
    takes: endsInValue,
    write: (kind, keyword, index) => ({
      above: [
        `function f${index}()`,
        "  local function wanted()",
        ...indented(wantedFrom(kind).flatMap((line) => line.split("\n")), 4),
        "  end",
        `  if ${readIn(kind, both(keyword, armOf(kind), "0"))} == wanted() then`,
        "    return wanted()",
        "  end",
        '  return "another value"',
        "end",
      ].flatMap((line) => line.split("\n")),
      answer: `tostring(f${index}())`,
    }),
  },
  {
    name: "an arm in a scene's `if` header",
    takes: (kind) => onLine(kind) && endsInValue(kind),
    write: (kind, keyword, index) => ({
      scene: [
        `& local v${index} = "another value"`,
        `& local wanted${index} = (function() ${wantedFrom(kind).join(" ")} end)()`,
        `if wanted${index} == ${readIn(kind, both(keyword, armOf(kind), "0"))} then`,
        `  & v${index} = wanted${index}`,
        "end",
      ],
      answer: `tostring(v${index})`,
    }),
  },
];

const CONTROL_PLACES: readonly CodePlace[] = [
  inFunction("a function's body", ({ body, value }) => [body, `return ${value}`].filter((line) => line !== "")),
  inScene("a scene's `&` line", (kind, _keyword, local) => `& do ${assigning(kind, local)} end`, onLine),
];

const CODE_PLACES: readonly CodePlace[] = [
  inFunction("an arm a function returns", (kind, keyword) => `return ${both(keyword, armOf(kind), "0")}`),
  inFunction("an arm written over several lines", ({ body, value }, keyword) => [
    `return ${headOf(keyword)} | ${armsOf(keyword, "")[0]}`.trimEnd(),
    ...indented([body, value].flatMap((lines) => (lines === "" ? [] : lines.split("\n")))),
    "end",
  ]),
  inFunction("an arm below the keyword", (kind, keyword) => {
    const [head, ...arms] = bothOverLines(keyword, armOf(kind), "0");
    return [`return ${head}`, ...arms];
  }),
  inFunction("an arm between touching bars", (kind, keyword) => `return ${bothTouching(keyword, armOf(kind), "0")}`),
  inFunction("an arm of an arm a function returns", (kind, keyword) => `return ${both(keyword, both(keyword, armOf(kind), "0"), "0")}`),
  inFunction("an arm inside a larger expression", (kind, keyword) => `return true and (${both(keyword, armOf(kind), "0")})`),
  inFunction("an arm in a call's arguments", (kind, keyword) => `return keep(${both(keyword, armOf(kind), "0")})`),
  statement("an arm of a statement in a function", (run, keyword) => both(keyword, run, "r = 0")),
  statement("an arm of a statement in a function, over several lines", (run, keyword) => bothOverLines(keyword, run, "r = 0")),
  statement("an arm of a statement in a function, between touching bars", (run, keyword) => bothTouching(keyword, run, "r = 0")),
  statement("an arm of an arm of a statement in a function", (run, keyword) => both(keyword, both(keyword, run, "r = 0"), "r = 0")),
  inScene("an arm of `& local`", (kind, keyword, local) => `& local ${local} = ${oneLine(keyword, armOf(kind))}`),
  inScene("an arm of `& local`, before another arm", (kind, keyword, local) => `& local ${local} = ${both(keyword, armOf(kind), "0")}`),
  inScene("an arm of `& local`, in parentheses", (kind, keyword, local) => `& local ${local} = (${oneLine(keyword, armOf(kind))})`),
  inScene("an arm of a statement on an `&` line", (kind, keyword, local) => `& ${both(keyword, assigning(kind, local), `${local} = 0`)}`, onLine),
  ...IF_HEADERS,
  inText("an arm in braces", "text", (arm, keyword) => both(keyword, arm, "0")),
  inText("an arm of an arm in braces", "text", (arm, keyword) => both(keyword, both(keyword, arm, "0"), "0")),
  inText("an arm in a choice's text", "option", (arm, keyword) => both(keyword, arm, "0")),
];

const answering = (place: CodePlace, keyword: Keyword, { name, kinds }: KindGroup): AnsweredBatch => ({
  name: `${place.name}, ${name}`,
  keyword,
  place: place.name,
  cases: kinds
    .filter((kind) => place.takes(kind))
    .map((kind) => ({
      name: kind.name,
      write: (index) => place.write(kind, keyword, index),
      answer: (luau) => kind.answer ?? inLuau(luau, [kind.body, `return ${kind.value}`], readAs(kind, "v")),
    })),
});

const holdsCases = ({ cases }: AnsweredBatch): boolean => cases.length > 0;

export const CONTROL_BATCHES: readonly AnsweredBatch[] = CONTROL_PLACES.flatMap((place) => KIND_GROUPS.map((group) => answering(place, "cycle", group))).filter(holdsCases);

const SHORT_GROUP: KindGroup = { name: "the short list", kinds: SHORT_KINDS };

export const CODE_BATCHES: readonly AnsweredBatch[] = KEYWORDS.flatMap((keyword) =>
  CODE_PLACES.flatMap((place) => (runsFullList(keyword) ? KIND_GROUPS : [SHORT_GROUP]).map((group) => answering(place, keyword, group))),
)
  .filter(holdsCases)
  .map((batch) => ({ ...batch, name: `\`${batch.keyword}\`, ${batch.name}` }));
