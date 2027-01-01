import { indented, KEYWORDS, oneLine, otherArm, overLines, passValue, playsInRandomOrder, runsFullList, touching, type Keyword } from "./alternators";
import { inLuau, type AnsweredBatch, type AnsweredCase } from "./sweep";

type Alternator = (first: string, other: string) => string;
type Layout = (keyword: Keyword, first: string, other: string, value?: string) => string;

interface ExitPlace {
  readonly name: string;
  readonly inScene: boolean;
  write(keyword: Keyword, exit: string, options: { readonly value?: string | undefined; readonly inBothArms?: boolean }): readonly string[];
}

const onLines: Layout = (...written) => overLines(...written).join("\n");

const place = (name: string, layout: Layout, write: (alternator: Alternator, exit: string) => string | readonly string[], inScene = false): ExitPlace => ({
  name: `an exit in an arm of ${name}`,
  inScene,
  write: (keyword, exit, { value, inBothArms }) =>
    [write((first, other) => layout(keyword, first, inBothArms ? otherArm(keyword, first, other) : other, value), exit)].flat().flatMap((lines) => lines.split("\n")),
});

const ADD = "n = n + 20";

const LEAVING_PLACES: readonly ExitPlace[] = [
  place("a statement in a function", oneLine, (alternator, exit) => alternator(exit, ADD)),
  place("a statement in a function, over several lines", onLines, (alternator, exit) => alternator(exit, ADD)),
  place("a statement in a function, between touching bars", touching, (alternator, exit) => alternator(exit, ADD)),
  place("a statement in a statement's arm in a function", oneLine, (alternator, exit) => alternator(alternator(exit, ADD), ADD)),
  place("the whole value of a function's `local`", oneLine, (alternator, exit) => [`local v = ${alternator(exit, "20")}`, "n = n + v"]),
  place("the whole value of a function's `local`, between touching bars", touching, (alternator, exit) => [`local v = ${alternator(exit, "20")}`, "n = n + v"]),
  place("a statement on an `&` line", oneLine, (alternator, exit) => `& ${alternator(exit, ADD)}`, true),
  place("the whole value of an `& local`", oneLine, (alternator, exit) => [`& local v = ${alternator(exit, "20")}`, "& n = n + v"], true),
];

const VALUED_PLACES: readonly ExitPlace[] = [
  place("a returned value", oneLine, (alternator, exit) => `do return ${alternator(exit, "1")} end`),
  place("an assigned value", oneLine, (alternator, exit) => `n = ${alternator(exit, "1")}`),
  place("a call's arguments", oneLine, (alternator, exit) => `n = keep(${alternator(exit, "1")})`),
  place("a concatenation", oneLine, (alternator, exit) => `local v = "p" .. (${alternator(exit, "1")})`),
  place("an `if` header", oneLine, (alternator, exit) => [`if ${alternator(exit, "1")} then`, "  n = 1", "end"]),
  place("an arm of a returned value's arm", oneLine, (alternator, exit) => `do return ${alternator(alternator(exit, "1"), "1")} end`),
  place("a call's arguments on an `&` line", oneLine, (alternator, exit) => `& n = keep(${alternator(exit, "1")})`, true),
  place("a concatenation on an `&` line", oneLine, (alternator, exit) => `& local v = "p" .. (${alternator(exit, "1")})`, true),
  place("a scene's `if` header", oneLine, (alternator, exit) => [`if ${alternator(exit, "1")} then`, "  & n = 1", "end"], true),
  place("an alternator in braces on a story line", oneLine, (alternator, exit) => `Row {${alternator(exit, "1")}} more.`, true),
  place("a choice's text", oneLine, (alternator, exit) => ["choose", `  + Go {${alternator(exit, "1")}} now`, "    Body.", "end"], true),
];

const EXITS = ["return 7", "return", "break", "continue", "if true then break end", "if true then return 7 end"];
const SHORT_EXITS = ["return 7", "return", "break"];
const exitsUnder = (keyword: Keyword) => (runsFullList(keyword) ? EXITS : SHORT_EXITS);
const leavesFunction = (exit: string) => exit.includes("return");

const looped = (body: readonly string[]) => ["local n = 0", "for i = 1, 2 do", "  n = n + 1", ...indented(body), "  n = n + 10", "end", "return n"];
const unlooped = (body: readonly string[]) => ["local n = 0", ...body, "return n"];
const loopedScene = (body: readonly string[]) => ["for i = 1, 2 do", "  & n = n + 1", ...indented(body), "  & n = n + 10", "end"];

const asBlock = (exit: string, both: boolean) => [`if i == 1 or ${both} then`, `  ${exit}`, "else", `  ${ADD}`, "end"];

const leavingCase = (keyword: Keyword, { inScene, write }: ExitPlace, exit: string, inLoop: boolean): AnsweredCase => ({
  name: `\`${exit}\` ${inLoop ? "in a loop" : "outside a loop"}`,
  write: (index) => {
    const body = write(keyword, exit, { value: inLoop ? passValue(keyword) : undefined, inBothArms: true });
    if (inScene) {
      const numbered = loopedScene(body).map((line) => line.replace(/\b[nv]\b/g, (name) => `${name}${index}`));
      return { scene: [`& local n${index} = 0`, ...numbered], answer: `tostring(n${index})` };
    }
    return { above: [`function f${index}()`, ...indented(inLoop ? looped(body) : unlooped(body)), "end"], answer: `tostring((f${index}()))` };
  },
  answer: (luau) => inLuau(luau, inLoop ? looped(asBlock(exit, playsInRandomOrder(keyword))) : unlooped(asBlock(exit, true)), "tostring(v)"),
});

export const EXIT_BATCHES: readonly AnsweredBatch[] = KEYWORDS.flatMap((keyword) =>
  LEAVING_PLACES.map((leaving): AnsweredBatch => {
    const exits = exitsUnder(keyword).filter((exit) => !leaving.inScene || !leavesFunction(exit));
    return {
      name: `\`${keyword}\`, ${leaving.name}`,
      keyword,
      place: leaving.name,
      cases: [
        ...exits.map((exit) => leavingCase(keyword, leaving, exit, true)),
        ...exits.filter(leavesFunction).map((exit) => leavingCase(keyword, leaving, exit, false)),
      ],
    };
  }),
);

export type ExpectedReport =
  | { readonly kind: "the exit's own error"; readonly keyword: string }
  | { readonly kind: "one error at"; readonly text: string }
  | { readonly kind: "an error and its closers at"; readonly text: string }
  | { readonly kind: "the errors of"; readonly script: string };

export interface ReportedCase {
  readonly name: string;
  readonly keyword: Keyword;
  readonly place: string;
  readonly script: string;
  readonly expects: ExpectedReport;
}

const reportedScript = (body: readonly string[], inScene: boolean, inLoop: boolean): string =>
  [
    "function keep(v) return v end",
    ...(inScene
      ? ["scene start", "  & local n = 0", ...indented(inLoop ? loopedScene(body) : body), "  Got {n}.", "end"]
      : ["function f()", ...indented(inLoop ? looped(body) : unlooped(body)), "end", "scene start", "  Got {f()}.", "end"]),
    "",
  ].join("\n");

const keywordOf = (exit: string) => /return|break|continue/.exec(exit)![0];

const hasSomethingToLeave = (exit: string, inScene: boolean, inLoop: boolean) => (leavesFunction(exit) ? !inScene : inLoop);

const valuedCases = (keyword: Keyword): ReportedCase[] =>
  VALUED_PLACES.flatMap((valued) =>
    exitsUnder(keyword).flatMap((exit) =>
      [true, false].map((inLoop): ReportedCase => ({
        name: `\`${exit}\` ${inLoop ? "in a loop" : "outside a loop"}`,
        keyword,
        place: valued.name,
        script: reportedScript(valued.write(keyword, exit, { value: inLoop ? passValue(keyword) : undefined }), valued.inScene, inLoop),
        expects: hasSomethingToLeave(exit, valued.inScene, inLoop) ? { kind: "the exit's own error", keyword: keywordOf(exit) } : { kind: "one error at", text: keywordOf(exit) },
      })),
    ),
  );

const misplacedCases = (keyword: Keyword): ReportedCase[] =>
  LEAVING_PLACES.flatMap((leaving) =>
    exitsUnder(keyword)
      .filter((exit) => !leavesFunction(exit) || leaving.inScene)
      .map((exit): ReportedCase => ({
        name: `\`${exit}\` with nothing to leave`,
        keyword,
        place: leaving.name,
        script: reportedScript(leaving.write(keyword, exit, {}), leaving.inScene, false),
        expects: { kind: "the errors of", script: reportedScript([`${leaving.inScene ? "& " : ""}if true then ${exit} end`], leaving.inScene, false) },
      })),
  );

const AFTER_EXIT = ["return 7 local a = 2", "break local a = 2", "continue local a = 2", "return 7\nlocal a = 2", "break\nlocal a = 2"];

const followedCases = (keyword: Keyword): ReportedCase[] =>
  LEAVING_PLACES.flatMap((leaving) =>
    (runsFullList(keyword) ? AFTER_EXIT : AFTER_EXIT.slice(0, 2))
      .filter((written) => !leaving.inScene || (!leavesFunction(written) && !written.includes("\n")))
      .map((written): ReportedCase => ({
        name: `a statement after \`${written.split(/\s*local/)[0]}\`${written.includes("\n") ? ", on a line of its own" : ""}`,
        keyword,
        place: leaving.name,
        script: reportedScript(leaving.write(keyword, written, { value: passValue(keyword) }), leaving.inScene, true),
        expects: leaving.inScene
          ? { kind: "the errors of", script: reportedScript([`& if i == 1 then ${written} end`], true, true) }
          : { kind: "an error and its closers at", text: "local a" },
      })),
  );

export const REPORTED_CASES: readonly ReportedCase[] = KEYWORDS.flatMap((keyword) => [...valuedCases(keyword), ...misplacedCases(keyword), ...followedCases(keyword)]);
