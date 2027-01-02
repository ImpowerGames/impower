import { describe, expect, test } from "vitest";
import { compileScript, placedErrorsOf, placeOf } from "../program/programHarness";
import { collectDiagnostics } from "../runtime/runtimeTestHarness";
import { programListing } from "../programListing";
import { coded } from "../reportText";

const text = (...lines: string[]) => lines.join("\n") + "\n";
const indented = (lines: string[]) => lines.map((line) => `  ${line}`);
const scene = (...body: string[]) => text("scene start", ...indented(body), "  After.", "end");
const loop = (...body: string[]) => scene("for i = 1, 3 do", ...indented(body), "end");

const errors = (source: string) => placedErrorsOf(compileScript(source).program);
const errorAt = (source: string, marked: string, message: string) => {
  const before = source.slice(0, source.indexOf(marked)).split("\n");
  return [[placeOf(before.length - 1, before.at(-1)!.length, marked), message]];
};

describe("a break or continue in an option in braces on a story line (I-5084)", () => {
  const refused = (source: string, keyword: string) =>
    expect(errors(source)).toEqual(errorAt(source, keyword, coded("exit-from-inline-arm", { keyword })));

  describe.each(["break", "continue"])("`%s` is one error at the keyword", (keyword) => {
    test.each([
      ["as the whole option", `Row {cycle | ${keyword} | 1 end} more.`],
      ["in an if", `Row {cycle | if true then ${keyword} end 2 | 1 end} more.`],
      ["in a match", `Row {match i | 1 => ${keyword} | other => 1 end} more.`],
      ["in a plural", `Row {plural i | one => ${keyword} | other => 1 end} more.`],
      ["in a local's alternator", `Row {cycle | local v = cycle | ${keyword} end 1 | 1 end} more.`],
      ["in dialogue", `HERO: Row {cycle | ${keyword} | 1 end} more.`],
      ["in braces that are the whole line", `{cycle | ${keyword} | 1 end}`],
    ])("%s", (_name, line) => refused(loop(line), keyword));

    test("in a line that an option of a story alternator holds", () =>
      refused(loop("cycle", `  | Row {cycle | ${keyword} | 1 end} more.`, "  | One.", "end"), keyword));
  });

  test("an alternator that is another option's value keeps its one error", () => {
    const source = loop("Row {cycle | cycle | break end | 1 end} more.");
    expect(errors(source)).toEqual(errorAt(source, "break", coded("exit-from-valued-arm", { keyword: "break" })));
  });

  test.each([
    ["in braces on a story line", (arm: string) => `Row {cycle | ${arm} | 1 end} more.`],
    ["in a value", (arm: string) => `Row {tostring(cycle | ${arm} | 1 end)} more.`],
  ])("the program built beside the error finishes the line as with an option that does nothing: %s", (_name, line) => {
    const listing = (arm: string) => programListing(compileScript(loop(line(arm))).program.chunks);
    expect(listing("break")).toEqual(listing("do end"));
    expect(listing("continue")).toEqual(listing("do end"));
  });

  test("with no loop around it, the error is that there is none", () => {
    const source = scene("Row {cycle | break | 1 end} more.");
    expect(errors(source)).toEqual(errorAt(source, "break", "break statement must be inside a loop"));
  });

  test.each(["while true do break end 2", "for j = 1, 2 do continue end 2", "local function g() return 3 end g()"])(
    "an option may hold a loop or a function with an exit of its own: %s",
    (arm) => expect(errors(loop(`Row {cycle | ${arm} | 1 end} more.`))).toEqual([]),
  );
});

describe("a return in an option used as a value is one error (I-5085)", () => {
  const VALUE = "(cycle | return 5 | 1 end)";
  const inScene = coded("return-in-scene", { name: "start" });
  const fromValue = coded("exit-from-valued-arm", { keyword: "return" });

  test.each([
    ["a local in a scene", scene(`& local v = "p" .. ${VALUE}`), inScene],
    ["an if in a scene", scene(`if ${VALUE} then`, "  Hi.", "end"), inScene],
    ["an option's text", scene("choose", "  + Go {cycle | return 5 | 1 end} now", "    Ok.", "end"), inScene],
    ["braces on a story line", scene("Row {cycle | return 5 | 1 end} more."), inScene],
    ["an option with a bare return", scene("Row {cycle | 1 | return end} more."), inScene],
    ["a divert's argument", scene(`-> b${VALUE}`) + text("scene b(x)", "  Hi.", "end"), inScene],
    ["a branch", text("scene start", "  After.", "  branch b", `    & local v = "p" .. ${VALUE}`, "    Hi.", "  end", "end"), coded("return-in-branch", { name: "b" })],
    ["a store", text(`store s = "p" .. ${VALUE}`) + scene(), coded("return-at-file-scope")],
    ["a function", text("function f()", `  local v = "p" .. ${VALUE}`, "end") + scene(), fromValue],
    ["a closure in a scene", scene(`& local f = function() local v = "p" .. ${VALUE} end`), fromValue],
    ["a method of a define", text("define a {", `  f = function() local x = "p" .. ${VALUE} return 1 end`, "}") + scene(), fromValue],
    ["a layout's text", text("layout hud {", '  box "{cycle | return 5 | 1 end}"', "}") + scene(), fromValue],
    ["a layout's if", text("layout hud {", `  if ${VALUE} then`, '    box "a"', "  end", "}") + scene(), fromValue],
  ])("in %s", (_name, source, message) => {
    expect(errors(source)).toEqual(errorAt(source, message !== fromValue && source.includes("return 5") ? "return 5" : "return", message));
  });

  test("each of several in one scene", () => {
    const source = scene("Row {cycle | return 1 | 1 end} more.", "& local v = { (cycle | return 2 | 1 end), (cycle | return 3, 4 | 1 end) }");
    expect(errors(source).sort()).toEqual(["return 1", "return 2", "return 3, 4"].flatMap((exit) => errorAt(source, exit, inScene)).sort());
  });

  test.each(["match 1 | 1 => return 5 | other => 1 end", "queue | return 5 | 1 end", "chain | return 5 | 1 end", "shuffle | return 5 | 1 end", "plural 1 | one => return 5 | other => 1 end"])(
    "in a scene, under every keyword: %s",
    (alternator) => {
      const source = scene(`& local v = "p" .. (${alternator})`);
      expect(errors(source)).toEqual(errorAt(source, "return 5", inScene));
    },
  );

  test.each([
    ["in braces on a story line in a scene", (arm: string) => scene(`Row {cycle | ${arm} | 1 end} more.`)],
    ["in a value in a scene", (arm: string) => scene(`Row {tostring(cycle | ${arm} | 1 end)} more.`)],
    ["in a function", (arm: string) => text("function f()", `  local v = "p" .. tostring(cycle | ${arm} | 1 end)`, "  return v", "end") + scene("Row {f()}.")],
  ])("the program built beside the error goes on as with an option that does nothing: %s", (_name, source) => {
    const listing = (arm: string) => programListing(compileScript(source(arm)).program.chunks);
    for (const exit of ["return 5", "return (queue | 2 | 3 end)", "return 1, 2", "if true then return 5 end", "if true then return end"]) {
      expect(listing(exit)).toEqual(listing(exit.startsWith("if") ? "if true then end" : "do end"));
    }
  });

  test("a function written in the option keeps its own return", () => {
    const source = scene("Row {cycle | local function g() return 3 end g() | 1 end} more.");
    const { program } = compileScript(source);
    expect(placedErrorsOf(program)).toEqual([]);
    expect(programListing(program.chunks).join()).toContain("Return");
  });

  test("in a .sdm file's own code", () => {
    expect(collectDiagnostics(text(`local v = "p" .. ${VALUE}`), "inmemory:///util.sdm").errorMessages).toEqual([fromValue]);
  });
});
