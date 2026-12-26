import { afterEach, describe, expect, test, vi } from "vitest";
import { runDeclarationText, runWrapperFunctionName, runWrapperUri } from "../../src/compiler/story/runWrapper";
import { AnalysisSession, currentCheckerDiagnostics, disposeAnalyses, URI, type Step } from "./analysisSession";

vi.setConfig({ testTimeout: 60000 });
afterEach(disposeAnalyses);

const strict = (body: string) => `---\ntypecheck: strict\n---\n\n${body}`;

function sameAsFresh(step: Step): string[] {
  expect(step.warm.diagnostics).toEqual(step.fresh.diagnostics);
  expect(step.warm.types).toEqual(step.fresh.types);
  return step.warm.diagnostics[URI]!;
}
const work = ({ checked, reused, sent }: Step) => ({ checked, reused, sent });

const STORY = strict(`local count: number = 0

function greet(name: string): string
  return "Hi " .. name
end

function double(x)
  return x * 2
end

scene alpha
  & count = count + 1 -- one visit
  local label: string = greet("Alpha")
  Alpha looks around.
end

scene beta
  local total: number = count + 1
  local line: string = greet("Beta")
  Beta looks around.
end

scene gamma
  local twice: string = double(3)
end
`);
const TWICE = "TypeMismatch: Expected this to be 'string', but got 'number'";

describe("work an edit causes", () => {
  test("nothing, a story edit and a comment edit send and check nothing, and warnings move with their lines", async () => {
    const session = await AnalysisSession.start(STORY);
    const idle = await session.step();
    expect(sameAsFresh(idle)).toEqual(expect.arrayContaining([`27:24-27:33 ${TWICE}`]));
    expect(work(idle)).toEqual({ checked: 0, reused: 4, sent: 0 });
    expect(idle.warm.result.stats).toMatchObject({ update: undefined, check: undefined });

    const story = await session.edit("  Alpha looks around.\n", "  Alpha looks around, then leaves.\n  Somebody knocks.\n");
    expect(sameAsFresh(story)).toEqual(expect.arrayContaining([`28:24-28:33 ${TWICE}`]));
    expect(work(story)).toEqual({ checked: 0, reused: 4, sent: 0 });
    expect(story.warm.result.stats).toMatchObject({ update: undefined, check: undefined });

    const comment = await session.edit("-- one visit", "-- one more visit to the room");
    sameAsFresh(comment);
    expect(work(comment)).toEqual({ checked: 0, reused: 4, sent: 0 });
  });

  test("a scene edit checks that scene", async () => {
    const session = await AnalysisSession.start(STORY);
    const step = await session.edit("local total: number", "local total: string");
    expect(sameAsFresh(step)).toEqual(expect.arrayContaining(["21:24-21:33 TypeMismatch: Expected this to be 'string', but got 'number'"]));
    expect(work(step)).toEqual({ checked: 1, reused: 3, sent: 1 });
    expect(step.warm.result.stats).toMatchObject({ decodedUnits: 1, parsedModules: 0 });
    const cold = step.fresh.result.stats;
    expect(cold).toMatchObject({ sentUnits: 4, decodedUnits: 4, checkedUnits: 4, reusedUnits: 0, parsedModules: 0 });
    expect(step.warm.result.stats.update!.inputBytes).toBeLessThan(cold.update!.inputBytes / 2);

    const back = await session.edit("local total: string", "local total: number");
    expect(sameAsFresh(back).some((warning) => warning.startsWith("21:"))).toBe(false);
  });

  test("a function's body checks its file's functions only, however many lines it gains", async () => {
    const session = await AnalysisSession.start(STORY);
    const longer = await session.edit('  return "Hi " .. name\n', '  local start = "Hi "\n  local all = start .. name\n  return all\n');
    sameAsFresh(longer);
    expect(work(longer)).toEqual({ checked: 1, reused: 3, sent: 1 });

    const wrong = await session.edit("  return all\n", "  return 42\n");
    expect(sameAsFresh(wrong)).toEqual(expect.arrayContaining(["9:9-9:11 TypeMismatch: Expected this to be 'string', but got 'number'"]));
    expect(work(wrong)).toEqual({ checked: 1, reused: 3, sent: 1 });
  });

  test("a function's signature checks its callers and no other scene", async () => {
    const session = await AnalysisSession.start(STORY);
    const step = await session.edit("greet(name: string)", "greet(name: number)");
    expect(sameAsFresh(step)).toEqual(
      expect.arrayContaining([
        "16:30-16:37 TypeMismatch: Expected this to be 'number', but got 'string'",
        "22:29-22:35 TypeMismatch: Expected this to be 'number', but got 'string'",
      ]),
    );
    expect(work(step)).toEqual({ checked: 3, reused: 1, sent: 1 });
  });

  test("adding, moving and removing scenes keeps the others' checks", async () => {
    const session = await AnalysisSession.start(STORY);
    const added = await session.edit("scene alpha\n", "scene first\n  local wrong: number = greet(\"a\")\nend\n\nscene alpha\n");
    expect(sameAsFresh(added)).toEqual(expect.arrayContaining(["15:24-15:34 TypeMismatch: Expected this to be 'number', but got 'string'"]));
    expect(work(added)).toEqual({ checked: 1, reused: 4, sent: 1 });

    const beta = 'scene beta\n  local total: number = count + 1\n  local line: string = greet("Beta")\n  Beta looks around.\nend\n\n';
    const removed = await session.edit(beta, "");
    sameAsFresh(removed);
    expect(work(removed)).toEqual({ checked: 0, reused: 4, sent: 0 });

    const moved = await session.edit("scene first\n", `${beta}scene first\n`);
    sameAsFresh(moved);
    expect(work(moved)).toEqual({ checked: 1, reused: 4, sent: 1 });

    const cleared = await session.edit('  local wrong: number = greet("a")\n', "");
    expect(sameAsFresh(cleared).some((warning) => warning.includes("'number', but got 'string'"))).toBe(false);
    expect(work(cleared)).toEqual({ checked: 0, reused: 4, sent: 0 });
  });
});

describe("what a unit depends on", () => {
  test("a change to an alias another alias is defined through reaches the unit that names only the outer one", async () => {
    const session = await AnalysisSession.start(
      strict(`type Inner = { hp: number }
type Outer = { inner: Inner }
function make(): Outer
  return { inner = { hp = 1 } }
end

scene a
  local outer: Outer = make()
  local hp: number = outer.inner.hp
end

scene b
  local n: number = 1
end
`),
    );
    const changed = await session.edit("{ hp: number }", "{ hp: string }");
    expect(sameAsFresh(changed)).toEqual([
      "7:26-7:27 TypeMismatch: Expected this to be 'string', but got 'number'",
      "12:21-12:35 TypeMismatch: Expected this to be 'number', but got 'string'",
    ]);
    expect(work(changed)).toEqual({ checked: 2, reused: 1, sent: 1 });
    const back = await session.edit("{ hp: string }", "{ hp: number }");
    expect(sameAsFresh(back)).toEqual([]);
  });

  test("a name that starts or stops being declared reaches the units that mention it", async () => {
    const session = await AnalysisSession.start(
      strict(`local count: number = 0

scene a
  local v: boolean = bonus
  local p: string = tostring(1)
end

scene b
  local n: number = count
end
`),
    );
    const unknown = "7:21-7:26 UnknownSymbol: Unknown global 'bonus'; consider assigning to it first";
    const declared = await session.edit("local count: number = 0\n", 'local count: number = 0\nlocal bonus: string = "x"\n');
    expect(sameAsFresh(declared)).toEqual(["8:21-8:26 TypeMismatch: Expected this to be 'boolean', but got 'string'"]);
    expect(work(declared)).toEqual({ checked: 2, reused: 1, sent: 1 });
    const gone = await session.edit('local bonus: string = "x"\n', "");
    expect(sameAsFresh(gone)).toEqual([unknown]);
    expect(work(gone)).toEqual({ checked: 2, reused: 1, sent: 1 });

    const shadow = "function tostring(x: number): number\n  return x\nend\n";
    const shadowed = await session.edit("local count: number = 0\n", `local count: number = 0\n${shadow}`);
    expect(sameAsFresh(shadowed)).toEqual(expect.arrayContaining(["11:20-11:31 TypeMismatch: Expected this to be 'string', but got 'number'"]));
    expect(work(shadowed)).toEqual({ checked: 2, reused: 1, sent: 1 });
    const unshadowed = await session.edit(shadow, "");
    expect(sameAsFresh(unshadowed)).toEqual([unknown]);

    const program = await session.edit("scene b\n", "scene bonus\n  Bonus.\nend\n\nscene b\n");
    expect(sameAsFresh(program)).toEqual([]);
    expect(work(program)).toEqual({ checked: 1, reused: 2, sent: 0 });
    const renamed = await session.edit("scene bonus\n", "scene other\n");
    expect(sameAsFresh(renamed)).toEqual([unknown]);
    expect(work(renamed)).toEqual({ checked: 1, reused: 2, sent: 0 });
  });

  test("type functions: a helper, a captured alias, and a line that moves an error", async () => {
    const session = await AnalysisSession.start(
      strict(`type Kept = number
type function helper(t)
  return types.unionof(t, Kept)
end
type function widen(t)
  return helper(t)
end
type function fails(t)
  error("boom")
end

function plain(x: number): number
  return x
end

scene direct
  local v: widen<boolean> = true
  local w: boolean = v
end

scene failing
  local bad: fails<number> = nil
end

scene own
  type function mine(t)
    return helper(t)
  end
  local v: mine<boolean> = true
  local w: boolean = v
end

scene none
  local ok: number = plain(1)
end
`),
    );
    const boom = (line: number, at: number) =>
      expect.stringContaining(`${line}:13-${line}:26 UserDefinedTypeFunctionError: 'fails' type function errored at runtime: [string "fails"]:${at}: boom`);
    const first = await session.step();
    expect(sameAsFresh(first)).toEqual(
      expect.arrayContaining([expect.stringContaining("but got 'boolean | number'"), boom(25, 13)]),
    );

    const body = await session.edit("  return x\nend\n\nscene direct", "  local y = x\n  return y\nend\n\nscene direct");
    sameAsFresh(body);
    expect(work(body)).toEqual({ checked: 1, reused: 4, sent: 1 });

    const captured = await session.edit("type Kept = number", "type Kept = string");
    expect(sameAsFresh(captured)).toEqual(expect.arrayContaining([expect.stringContaining("but got 'boolean | string'")]));
    expect(captured.warm.diagnostics[URI]!.filter((warning) => warning.includes("but got 'boolean | string'"))).toHaveLength(2);

    const helper = await session.edit("types.unionof(t, Kept)", "types.unionof(t, types.any)");
    expect(sameAsFresh(helper).filter((warning) => warning.includes("but got 'boolean"))).toEqual([]);

    const moved = await session.edit("type function fails(t)\n", "type function fails(t)\n  local unused = 1\n");
    expect(sameAsFresh(moved)).toEqual(expect.arrayContaining([boom(27, 14)]));

    const story = await session.edit("type Kept = string\n", "Somebody speaks.\ntype Kept = string\n");
    expect(sameAsFresh(story)).toEqual(expect.arrayContaining([boom(28, 15)]));
    expect(work(story)).toEqual({ checked: 0, reused: 5, sent: 0 });
  });

  test("an exported alias of a type function that starts and stops failing (I-3965)", async () => {
    const session = await AnalysisSession.start(
      strict(`type function pick(t)
  error("boom")
end
export type Picked = pick<number>

scene uses
  local v: Picked = "text"
end

scene none
  local ok: number = 1
end
`),
    );
    const mismatch = (expected: string) => expect.stringContaining(`10:20-10:26 TypeMismatch: Expected this to be '${expected}', but got 'string'`);
    expect(sameAsFresh(await session.step())).toEqual(expect.arrayContaining([mismatch("pick<number>")]));

    const repaired = await session.edit(`error("boom")`, "return t");
    expect(sameAsFresh(repaired)).toEqual([mismatch("number")]);
    expect(repaired.checked).toBe(2);

    const broken = await session.edit("return t", `error("boom")`);
    expect(sameAsFresh(broken)).toEqual(expect.arrayContaining([mismatch("pick<number>")]));
    expect(broken.checked).toBe(2);
  });

  test("shared and separate tables, generics, defaults, metatables and property access", async () => {
    const session = await AnalysisSession.start(
      strict(`type Node = { value: number, next: Node? }
type Box<T = string> = { item: T }
type Pack<A... = (number, string)> = { fn: (A...) -> () }
type Access = { read x: number, write y: boolean, [string]: any }
local shared = {}
local other = shared
local meta = setmetatable({ x = 1 }, { __index = { y = "s" } })
function box<T>(x: T): Box<T>
  return { item = x }
end
function rec(n)
  return n and rec(n.next) or n
end
function access(a: Access): Access
  return a
end

scene a
  local node: Node = { value = 1, next = nil }
  local b: Box = { item = "s" }
  local g: string = box(1).item
  local y: string = meta.y
  local r = rec(node)
  local p: Pack = nil :: any
  p.fn(1, "x")
  shared.a = 1
  local o = other.a
  access(nil :: any).x = 2
end

scene b
  local x: number = 1
end
`),
    );
    sameAsFresh(await session.step());
    const body = await session.edit("  return a\nend", "  local kept = a\n  return kept\nend");
    sameAsFresh(body);
    expect(work(body)).toEqual({ checked: 1, reused: 2, sent: 1 });
    const edits: [string, string][] = [
      ["Box<T = string>", "Box<T = number>"],
      ["(number, string)", "(string, number)"],
      ['y = "s"', "y = 5"],
      ["local other = shared", "local other = {}"],
      ["read x: number", "x: number"],
      ["next: Node?", "next: Node"],
    ];
    for (const [find, replacement] of edits) {
      const step = await session.edit(find, replacement);
      sameAsFresh(step);
      expect([find, work(step)]).toEqual([find, { checked: 2, reused: 1, sent: 1 }]);
    }
  });

  test("a type named only in a method call's type arguments reaches the scene that calls it", async () => {
    const session = await AnalysisSession.start(
      strict(`type Alias = number

scene a
  local object = { id = function<T>(self: any, x: T): T return x end }
  local v: number = object:id<<Alias>>(1)
end

scene b
  local x: number = 1
end
`),
    );
    expect(sameAsFresh(await session.step())).toEqual([]);
    const step = await session.edit("type Alias = number", "type Alias = string");
    expect(sameAsFresh(step)).toEqual(expect.arrayContaining(["8:20-8:41 TypeMismatch: Expected this to be 'number', but got 'string'"]));
    expect(work(step)).toEqual({ checked: 2, reused: 1, sent: 1 });
  });

  test("a scene keeps its own version of the exports until four newer ones are in use", async () => {
    const names = ["a", "b", "c", "d", "e", "f"];
    const functions = names.map((name) => `function f${name}(x: number): number\n  return x\nend\n`).join("");
    const scenes = names.map((name) => `scene ${name}\n  local v: number = f${name}(1)\nend\n\n`).join("");
    const session = await AnalysisSession.start(strict(`${functions}\n${scenes}`));
    const checked = [2, 2, 2, 4];
    for (const [index, name] of names.slice(0, 4).entries()) {
      const step = await session.edit(`function f${name}(x: number): number`, `function f${name}(x: number): number?`);
      expect(sameAsFresh(step)).toHaveLength(index + 1);
      expect(work(step)).toEqual({ checked: checked[index], reused: 7 - checked[index]!, sent: 1 });
    }
    for (const name of names.slice(0, 4)) {
      sameAsFresh(await session.edit(`function f${name}(x: number): number?`, `function f${name}(x: number): number`));
    }
    expect(sameAsFresh(await session.step())).toEqual([]);
  });
});

describe("what a document holds", () => {
  test("Unicode, CRLF, multi-line constructs and shifted lines keep UTF-16 positions", async () => {
    const session = await AnalysisSession.start(
      strict(`local café: number = 1

scene first -- é😀
  local s: number = "é😀" -- 😀
  local t: number = \`x{café}\`
  local long: number = [[
é😀
]] .. "x"
  local wrong: string = ({
    a = 1,
  }).a
end

scene second
  local s: string = 1
end
`).replaceAll("\n", "\r\n"),
    );
    const start = await session.step();
    expect(sameAsFresh(start)).toEqual(expect.arrayContaining(["7:20-7:25 TypeMismatch: Expected this to be 'number', but got 'string'"]));
    const shifted = await session.edit("scene first", "😀 Somebody speaks.\r\n\r\nscene first");
    expect(sameAsFresh(shifted)).toEqual(expect.arrayContaining(["9:20-9:25 TypeMismatch: Expected this to be 'number', but got 'string'"]));
    expect(work(shifted)).toEqual({ checked: 0, reused: 3, sent: 0 });
  });

  test("the mode a file sets reaches each of its units without sending them again", async () => {
    const session = await AnalysisSession.start(strict("scene a\n  local s: string = 1\n  local t = nil\n  t.x = 1\nend\n"));
    expect(sameAsFresh(await session.step())).not.toEqual([]);
    const off = await session.edit("typecheck: strict", "typecheck: nocheck");
    expect(sameAsFresh(off)).toEqual([]);
    expect(work(off)).toEqual({ checked: 2, reused: 0, sent: 0 });
    const nonstrict = await session.edit("typecheck: nocheck", "typecheck: nonstrict");
    sameAsFresh(nonstrict);
    expect(work(nonstrict)).toEqual({ checked: 2, reused: 0, sent: 0 });
  });

  test("a .luau file's directive sets its mode, and each file keeps its own names", async () => {
    const file = "inmemory:///helpers.luau";
    const session = await AnalysisSession.start({
      [URI]: strict("local shared: number = 1\n\nscene a\n  local x: string = shared\nend\n"),
      [file]: '--!strict\nlocal x: number = "a"\nlocal y = shared\nreturn x\n',
    });
    const start = await session.step();
    sameAsFresh(start);
    expect(start.warm.diagnostics[file]).toEqual([
      "1:18-1:21 TypeMismatch: Expected this to be 'number', but got 'string'",
      "2:10-2:16 UnknownSymbol: Unknown global 'shared'; consider assigning to it first",
    ]);
    const off = await session.edit("--!strict", "--!nocheck", file);
    expect(off.warm.diagnostics[file]).toEqual([]);
    sameAsFresh(off);
    const unknown = await session.edit("--!nocheck", "--!stricter", file);
    expect(unknown.warm.diagnostics[file]).toEqual([
      "2:10-2:16 UnknownSymbol: Unknown global 'shared'; consider assigning to it first",
      "0:0-0:11 CommentDirective: Unknown comment directive 'stricter'; did you mean 'strict'?",
    ]);
    sameAsFresh(unknown);
  });

  test("a file a script runs is one unit in its own lines, checked as today's checker checks it", async () => {
    const wrapper = runWrapperFunctionName("inmemory:///tool.luau");
    const file = runWrapperUri("inmemory:///tool.luau", wrapper);
    const session = await AnalysisSession.start({
      [URI]: strict("scene a\n  local n: number = 1\nend\n"),
      [file]: runDeclarationText(wrapper, '--!strict\nlocal x: number = "a"\nlocal y = x\nreturn y'),
    });
    const start = await session.step();
    sameAsFresh(start);
    expect(start.warm.diagnostics[file]).toEqual(["3:18-3:21 TypeMismatch: Expected this to be 'number', but got 'string'"]);
    expect(start.warm.diagnostics).toEqual(currentCheckerDiagnostics(session.state));
    expect(start.warm.types).toContain(`${file} 4:6 number`);
    expect(work(start)).toEqual({ checked: 0, reused: 3, sent: 0 });
    const moved = await session.edit("local x", "\nlocal x", file);
    sameAsFresh(moved);
    expect(moved.warm.diagnostics[file]).toEqual(["4:18-4:21 TypeMismatch: Expected this to be 'number', but got 'string'"]);
    const fixed = await session.edit('"a"', "1", file);
    sameAsFresh(fixed);
    expect(fixed.warm.diagnostics[file]).toEqual([]);
    expect(work(fixed)).toEqual({ checked: 1, reused: 2, sent: 1 });
  });

  test("a require in a unit is any and reports nothing, as today's checker reads it", async () => {
    const session = await AnalysisSession.start(
      strict(`scene a
  local found = require("nowhere")
  local n: number = found
  local s: string = found.name
end
`),
    );
    const step = await session.step();
    expect(sameAsFresh(step)).toEqual([]);
    expect(currentCheckerDiagnostics(session.state)[URI]).toEqual([]);
    expect(step.warm.types).toContain(`${URI} 5:8 any`);
  });

  test("Sparkdown's own expressions and statements are typed as today's checker types them", async () => {
    const session = await AnalysisSession.start(
      strict(`define hero as character { name = "Raffles" }
store gold = 5

scene a(x: number, ...)
  local t = @\`hi {x}\`
  local s: string = t
  local u: string = "{x}"
  local j: string = table.concat({ t, "x" }, ", ")
  local k: string = #t + 1
  & gold = "a" .. 1
  local v: number = new character()
  local w, spare: number = new character()
  choose
    + go
      & x = "s"
  end
  -> b

  branch inner(k: number, z: string, ...)
    local m: string = k
    local n = x
  end
end

scene b
  local d: number = -> a
  local e: number = @/a+/
  local f: string = plural(gold)|one=>"is"|other=>"are"
end
`),
    );
    const step = await session.step();
    const warnings = sameAsFresh(step);
    expect(warnings).toEqual(currentCheckerDiagnostics(session.state)[URI]);
    expect(warnings).toEqual(
      expect.arrayContaining([
        "9:20-9:21 TypeMismatch: Expected this to be 'string', but got 'StoryText'",
        "18:12-18:15 TypeMismatch: Expected this to be 'number', but got 'string'",
      ]),
    );
    expect(step.warm.types).toEqual(expect.arrayContaining([`${URI} 8:12 StoryText`, `${URI} 10:20 string`, `${URI} 14:20 any`]));
    expect(step.warm.types.filter((type) => type.startsWith(`${URI} 22:15 `) || type.startsWith(`${URI} 22:26 `))).toEqual([`${URI} 22:15 number`, `${URI} 22:26 string`]);
  });
});
