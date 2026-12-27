import { afterEach, describe, expect, test, vi } from "vitest";
import { disposeAnalyses } from "../analysis-backend/analysisSession";
import { compileTyped } from "./compiledTypes";
import { STRICT } from "./typeReports";
import { compilerOf, lines, MAIN, OTHER } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 120000 });
afterEach(disposeAnalyses);

type Body = (run: string, value: string, n: number) => string[];

const indented = (body: readonly string[], by = "  ") => body.map((line) => by + line);
const arms = (head: string, first: string, second: string, one: readonly string[], other: readonly string[]) => [head, `  ${first}`, ...indented(one, "    "), `  ${second}`, ...indented(other, "    "), "end"];
const queue = (one: readonly string[], other: readonly string[]) => arms("queue", "|", "|", one, other);
const match = (one: readonly string[], other: readonly string[], subject = "1") => arms(`match ${subject}`, "| 1 =>", "| other =>", one, other);
const block = (head: string, body: readonly string[], end = "end") => [head, ...indented(body), end];
const fn = (n: number, body: readonly string[]) => block(`function f${n}()`, body);
const define = (n: number, body: readonly string[]) => block(`define tool${n} {`, body, "}");
const layout = (n: number, body: readonly string[]) => block(`layout hud${n} {`, body, "}");
const choose = (...body: string[]) => block("choose", body);
const button = (run: string) => `button "Go" @click={ ${run} }`;

const STORY: Record<string, Body> = {
  "a scene": (run) => [`& ${run}`],
  "the first arm of a queue": (run) => queue([`& ${run}`], ["Hi."]),
  "the last arm of a cycle": (run) => arms("cycle", "|", "|", ["Hi."], [`& ${run}`]),
  "an arm of a chain": (run) => arms("chain", "|", "|", [`& ${run}`], ["Hi."]),
  "an arm of a shuffle": (run) => arms("shuffle", "|", "|", [`& ${run}`], ["Hi."]),
  "an arm of a shuffle queue": (run) => arms("shuffle queue", "|", "|", [`& ${run}`], ["Hi."]),
  "an arm of a match": (run) => match([`& ${run}`], ["Hi."]),
  "the `other` of a match": (run) => match(["Hi."], [`& ${run}`]),
  "the subject of a match": (_, value) => match(["Hi."], ["Ho."], value),
  "the `other` of a plural": (run) => arms("plural 1", "| one =>", "| other =>", ["Hi."], [`& ${run}`]),
  "an arm in an arm": (run) => queue(arms("cycle", "|", "|", [`& ${run}`], ["Hi."]), ["Hi."]),
  "text in an arm": (_, value) => queue([`Got {${value}}.`], ["Hi."]),
  "a divert in an arm": (_, value) => queue([`-> two(${value})`], ["Hi."]),
  "a tunnel in an arm": (_, value) => queue([`-> two(${value}) ->`], ["Hi."]),
  "an `if` in an arm": (run) => queue(block("if true then", [`& ${run}`]), ["Hi."]),
  "an option in an arm": (run) => queue(choose("* One", `    & ${run}`), ["Hi."]),
  "an arm in a line of script": (run) => [`& queue | ${run} | print(1) end`],
  "the `other` of a match in a line of script": (run) => [`& match 1 | 1 => print(1) | other => ${run} end`],
  "an arm in a line of text": (_, value) => [`A {queue | {${value}} | b end} c.`],
  "an arm used as a value": (_, value) => [`& print(queue | ${value} | 2 end)`],
  "an arm in an arm used as a value": (_, value) => [`& print(queue | (cycle | ${value} | 3 end) | 2 end)`],
  "a match used as a value": (_, value) => [`& print(match 1 | 1 => 2 | other => ${value} end)`],
  "the subject of a match used as a value": (_, value) => [`& print(match ${value} | 1 => 2 | other => 3 end)`],
  "an `if`": (run) => ["if false then", "  Hi.", "elseif false then", "  Hi.", "else", `  & ${run}`, "end"],
  "the condition of an `if`": (_, value) => block(`if ${value} then`, ["Hi."]),
  "the condition of an `elseif`": (_, value) => ["if false then", "  Hi.", `elseif ${value} then`, "  Ho.", "end"],
  "a `for`": (run) => block("for i = 1, 2 do", [`& ${run}`]),
  "the bounds of a `for`": (_, value) => block(`for i = 1, ${value} do`, ["Hi."]),
  "a `while`": (run) => block("while false do", [`& ${run}`]),
  "a `repeat`": (run) => block("repeat", [`& ${run}`], "until true"),
  "the condition of a `repeat`": (_, value) => block("repeat", ["Hi."], `until ${value}`),
  "a `do`": (run) => block("do", [`& ${run}`]),
  "blocks in a line of script": (run) => [`& if true then repeat ${run} until true end`],
  "the body of an option": (run) => choose("* One", `    & ${run}`, "* Two", "    Hi."),
  "text of an option's body": (_, value) => choose("* One", `    Got {${value}}.`),
  "an option's label": (_, value) => choose(`* One {${value}}`, "    Hi."),
  "a divert on an option": (_, value) => choose(`* One -> two(${value})`),
  "a statement before the options": (run) => choose(`& ${run}`, "* One", "    Hi."),
  "an option under an `if`": (run) => choose("if true then", "  * One", `      & ${run}`, "end", "* Two", "    Hi."),
  "the `then` of a choose": (run) => ["choose", "  * One", "      Hi.", "then", `  & ${run}`, "end"],
  "an option in an option": (run) => choose("* One", ...indented(choose("* Two", `    & ${run}`), "    ")),
  "an arm in an option": (run) => choose("* One", ...indented(queue([`& ${run}`], ["Hi."]), "    ")),
  "a divert": (_, value) => block("if false then", [`-> two(${value})`]),
  "a tunnel": (_, value) => [`-> two(${value}) ->`],
  "text": (_, value) => [`Got **{${value}}** now.`],
  "a character's text": (_, value) => ["BOB:", `  Got {${value}}.`],
  "a tag": (_, value) => [`Hi. #a{${value}}`],
  "a call in double braces": (_, value) => [`Got {{print(${value})}}.`],
  "a string": (_, value) => [`& print("a {${value}}")`, `& print(\`a {${value}}\`)`],
  "a table in a table": (_, value) => [`& print({ a = { b = ${value} } })`],
  "a key of a table": (_, value) => [`& print({ [${value}] = 1 })`],
  "an `if` used as a value": (_, value) => [`& print(if ${value} then 1 else ${value})`],
  "an argument of a `new`": (_, value) => [`& print(new ware(${value}))`],
  "a table given to a `new`": (_, value) => [`& print(new ware({ price = ${value} }))`],
};

const ROOT: Record<string, Body> = {
  "a function": (run, _, n) => fn(n, [run]),
  "a scene's branch": (run, _, n) => block(`scene side${n}`, ["Hi.", ...block("branch inner", [`& ${run}`, "Hi."])]),
  "an arm in a branch": (run, _, n) => block(`scene side${n}`, ["Hi.", ...block("branch inner", queue([`& ${run}`], ["Hi."]))]),
  "an arm in a function": (run, _, n) => fn(n, queue([run], ["print(1)"])),
  "the `other` of a match in a function": (run, _, n) => fn(n, match(["print(1)"], [run])),
  "an arm in an `if` in a function": (run, _, n) => fn(n, block("if true then", queue([run], ["print(1)"]))),
  "an arm in a function in a function": (run, _, n) => fn(n, block("return function()", queue([run], ["print(1)"]))),
  "an arm used as a value in a function": (_, value, n) => fn(n, [`return queue | (match ${value} | 1 => ${value} | other => 3 end) | 2 end`]),
  "loops in a function": (run, _, n) => fn(n, block("for i = 1, 2 do", block("while true do", block("repeat", [run], "until true")))),
  "a function's string, `new` and shorthand call": (_, value, n) => fn(n, [`print { ${value} }`, `print(new ware(${value}))`, `return "a {${value}}"`]),
  "a function in a store's first value": (run, _, n) => [`store held${n} = { go = function() ${run} end }`],
  "a function in a definition": (run, _, n) => define(n, block("use = function(self)", [run])),
  "a method in a definition": (run, _, n) => define(n, block("function use()", [run])),
  "a definition's `init`": (run, _, n) => define(n, block("init = function(self)", [run])),
  "a definition's `init` method": (run, _, n) => define(n, block("function init()", [run])),
  "an arm in a function in a definition": (run, _, n) => define(n, block("use = function(self)", queue([run], ["print(1)"]))),
  "an arm in a definition's `init`": (run, _, n) => define(n, block("init = function(self)", queue([run], ["print(1)"]))),
  "an arm in a definition's `init` method": (run, _, n) => define(n, block("function init()", match(["print(1)"], [run]))),
  "an arm used as a value in a definition": (_, value, n) => define(n, block("use = function(self)", [`return queue | ${value} | 2 end`])),
  "a function in a nested block of a definition": (run, _, n) => define(n, block("box {", [`use = function() ${run} end`], "}")),
  "an `override`": (run) => block("override ware {", block("cost = function(self)", [run]), "}"),
  "a `replace`": (run) => block("replace good {", block("cost = function(self)", queue([run], ["print(1)"])), "}"),
  "a definition in a function": (run, _, n) => fn(n, define(n, block("use = function()", queue([run], ["print(1)"])))),
  "a handler": (run, _, n) => layout(n, [button(run)]),
  "a handler that is a call": (_, value, n) => layout(n, [`button "Go" @click=print(${value})`]),
  "a function in a handler": (run, _, n) => layout(n, [button(`local f = function() ${run} end`)]),
  "an arm in a handler": (run, _, n) => layout(n, ['button "Go" @click={', ...indented(queue([run], ["print(1)"])), "}"]),
  "a handler in a screen": (run, _, n) => block(`screen side${n} {`, [button(run)], "}"),
  "a handler in a component": (run, _, n) => block(`component card${n}(title) {`, [button(run)], "}"),
  "handlers under an `if`, a `for` and a match of a layout": (run, _, n) =>
    layout(n, [...block("if true then", [button("print(1)")], "else"), `  ${button("print(1)")}`, "end", ...block("for _, i in { 1 } do", [button("print(1)")]), "match 1 do", "case 1", `  ${button("print(1)")}`, "else", `  ${button(run)}`, "end"]),
  "the conditions of a layout": (_, value, n) => layout(n, [...block(`if ${value} then`, ['text "a"']), ...block(`for _, i in { ${value} } do`, ['text "a"']), `match ${value} do`, "case 1", '  text "a"', "end"]),
  "a layout's text and properties": (_, value, n) => layout(n, [`text #width={${value}} "a {${value}}"`]),
};

const WARES = lines("define ware {", "  price = 1", "  cost = function(self) return 1 end", "}", "define good {", "  price = 1", "}");
const PUT = lines("function put(t, k)", "  t[k] = 1", "  return 1", "end");
const FLOWS = lines("scene start", "  Hi.", "end", "scene two(a)", "  Hello.", "end");
const FILE = "inmemory:///more.luau";

interface Place {
  name: string;
  text: string;
}

const placesOf = (write: (n: number) => string, valueOf: (n: number) => string): Place[] => [
  ...Object.entries(STORY).map(([name, body], n) => ({ name, text: lines(...block(`scene place${n}`, body(write(n), valueOf(n), n))) })),
  ...Object.entries(ROOT).map(([name, body], i) => {
    const n = Object.keys(STORY).length + i;
    return { name, text: lines(...body(write(n), valueOf(n), n)) };
  }),
];

async function unknownPlaces(head: string, places: readonly Place[], fieldOf: (n: number) => string, others: Record<string, string>): Promise<string[]> {
  const unknown = places.length;
  const stores = [...places, 0].map((_, n) => `store bag${n} = { size = 1 }`);
  const reads = [...places, 0].map((_, n) => `  Got {${fieldOf(n)}}.`);
  const { program } = await compileTyped(compilerOf({ [MAIN]: head + lines("store cfg = { size = 7 }", ...stores, "scene reads", ...reads, "end") + FLOWS, ...others }), MAIN);
  const all = Object.values(program.diagnostics ?? {}).flat();
  expect(all.filter(({ severity }) => severity === 1)).toEqual([]);
  const from = head.split("\n").length - 1 + 1 + stores.length + 1;
  const missed = (program.diagnostics?.[MAIN] ?? []).filter(({ code }) => code === "UnknownProperty").map(({ range }) => range.start.line - from);
  expect(missed).toContain(unknown);
  expect(all.filter(({ code }) => code === "CannotExtendTable")).toEqual([]);
  return missed.filter((n) => n !== unknown).map((n) => places[n]!.name);
}

describe.each(Object.entries({ "the default mode": "", strict: STRICT }))("a field of a store is known in %s, wherever another file writes it (I-4263)", (_mode, head) => {
  test("as an assignment", async () => {
    const write = (n: number) => `cfg.extra${n} = 1`;
    const places = placesOf(write, (n) => `(function() ${write(n)} return 1 end)()`);
    expect(await unknownPlaces(head, places, (n) => `cfg.extra${n}`, { [OTHER]: head + WARES + places.map(({ text }) => text).join("") })).toEqual([]);
  });

  test("as a computed key of a store that is passed on", async () => {
    const pass = (n: number) => `put(bag${n}, 'extra')`;
    const places = placesOf(pass, pass);
    expect(await unknownPlaces(head, places, (n) => `bag${n}.extra`, { [OTHER]: head + WARES + PUT + places.map(({ text }) => text).join("") })).toEqual([]);
  });

  test("in a `.luau` file that a script runs", async () => {
    const places = [
      { name: "a function", text: lines("function add()", "  cfg.extra0 = 1", "end") },
      { name: "a method in blocks", text: lines("local m = {}", "function m:run()", "  for i = 1, 2 do", "    if i == 1 then", "      cfg.extra1 = 1", "    end", "  end", "end") },
      { name: "a function in a table", text: lines("return { add = function() cfg.extra2 = 1 end }") },
    ];
    expect(await unknownPlaces(head, places, (n) => `cfg.extra${n}`, { [OTHER]: lines("run more"), [FILE]: places.map(({ text }) => text).join("") })).toEqual([]);
  });
});
