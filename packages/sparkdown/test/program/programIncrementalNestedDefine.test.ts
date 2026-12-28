import { describe, expect, it } from "vitest";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import {
  coldSurface,
  CONFIG,
  divergence,
  quiet,
  surface,
  update,
} from "./incrementalOracleHarness";
import { MAIN_URI, programCompiler, storyBeats } from "./programHarness";

const editedElsewhere = (rest: string[]) =>
  quiet(() => {
    const text = ["scene start", "  hero: Not yet in scene 2.", "end", ...rest, ""].join("\n");
    const c = programCompiler({ [MAIN_URI]: text }, CONFIG);
    const before = c.compile().program;
    const from = text.indexOf("ene 2");
    const edited = update(c.compiler, text, 2, from, from + "ene 2".length, "// c");
    const incremental = surface(c.compile().program);
    const cold = coldSurface(edited);
    return {
      built: [!!before.chunks, !!incremental.chunks, !!cold.chunks],
      divergence: divergence(incremental, cold),
    };
  });

const inScene = (lines: string[]) => ["scene scene_9", ...lines, "hero: After the block.", "end"];

describe("a declaration nested in a block or a function, compiled incrementally", () => {
  it.each([
    ["a define indented under an if", inScene(["if trust > 2 then", "  define header {", "    & local h = function(n) return n + 1 end", "  }", "end"])],
    ["a define at column 0 under an if", inScene(["if trust > 2 then", "define header {", "  & local h = function(n) return n + 1 end", "}"])],
    ["a define between other statements of an if", inScene(["if trust > 2 then", "  hero: Before.", "define header {", "  & local h = function(n) return n + 1 end", "  hero: After.", "else", "  hero: Otherwise.", "end"])],
    ["a define whose method captures a block local", inScene(["if trust > 2 then", "  local k = 2", "  define header {", "    function get() return k end", "  }", "end"])],
    ["a define in a do block", inScene(["do", "  define header {", "    & local h = function(n) return n + 1 end", "  }", "end"])],
    ["a define in a function's body", inScene(["& local f = function()", "  define header {", "    & local h = function(n) return n + 1 end", "  }", "end"])],
    ["a define whose method captures a function's local", inScene(["& local f = function()", "  local k = 2", "  define header {", "    function get() return k end", "  }", "end"])],
    ["a define whose method captures a function's parameter", inScene(["& local f = function(k)", "  define header {", "    function get() return k end", "  }", "end"])],
    ["a define in a named function whose method captures its parameter", ["function outer(k)", "  define header {", "    function get() return k end", "  }", "end", ...inScene([])]],
    ["a define in a store's function whose method captures its parameter", ["store outer = function(k)", "  define header {", "    function get() return k end", "  }", "  return header", "end", ...inScene([])]],
    ["a define in a const's function whose method captures its parameter", ["const outer = function(k)", "  define header {", "    function get() return k end", "  }", "  return header", "end", ...inScene([])]],
    ["a define whose property reads a function's local", inScene(["& local f = function()", "  local k = 2", "  define header {", "    n = k", "  }", "end"])],
    ["a define in a named function whose property reads its parameter", ["function outer(k)", "  define header {", "    n { m = k, j = 1 }", "  }", "end", ...inScene([])]],
    ["a define in a named function whose bracketed key reads its parameter", ["function outer(k)", "  define header {", "    [k] = 1", "    n = 2", "  }", "end", ...inScene([])]],
    ["a const holding a function", inScene(["if trust > 2 then", "  const LIMIT = function(n) return n end", "end"])],
    ["a store holding a function", inScene(["if trust > 2 then", "  store saved = function(n) return n end", "end"])],
  ])("builds %s and matches the cold compile after an edit in another scene", (_, rest) => {
    const result = editedElsewhere(rest);
    expect(result.built, "first, incremental and cold compiles built programs").toEqual([true, true, true]);
    expect(result.divergence).toBeUndefined();
  });

  it("matches the cold compile while a later define of the same name is removed and restored", () => {
    const later = "\ndefine holder {\n  function get() return 99 end\n}\n";
    let text = [
      "function outer(k)",
      "  local doubled = k * 2",
      "  define holder {",
      "    function get() return doubled end",
      "  }",
      "  return holder",
      "end",
      "scene start",
      "  Opening line.",
      "  & local h = outer(4)",
      "  Holder says {h.get()}.",
      "end",
      "",
    ].join("\n") + later;
    const edits: ((t: string) => [number, number, string])[] = [
      (t) => [t.indexOf(later), t.indexOf(later) + later.length, ""],
      (t) => [t.indexOf("Opening line"), t.indexOf("Opening line") + "Opening line".length, "Opening line, edited"],
      (t) => [t.length, t.length, later],
      (t) => [t.indexOf("Opening line"), t.indexOf("Opening line") + "Opening line".length, "Opening line, edited"],
    ];
    quiet(() => {
      const c = programCompiler({ [MAIN_URI]: text }, CONFIG);
      expect(!!c.compile().program.chunks, "the first compile built a program").toBe(true);
      edits.forEach((edit, n) => {
        const [from, to, insert] = edit(text);
        text = update(c.compiler, text, n + 2, from, to, insert);
        const incremental = surface(c.compile().program);
        const cold = coldSurface(text);
        expect([!!incremental.chunks, !!cold.chunks], `edit ${n + 1} built programs`).toEqual([true, true]);
        expect(divergence(incremental, cold), `edit ${n + 1}`).toBeUndefined();
      });
    });
  });

  it.each([
    ["the function's own local", ["function outer(v)", "  local a = v", "  define holder {", "    n = a", "  }", "  return holder.n", "end"]],
    [
      "a local of a function further out",
      [
        "function outer(v)",
        "  local a = v",
        "  local inner = function()",
        "    define holder {",
        "      n = a",
        "    }",
        "    return holder.n",
        "  end",
        "  return inner()",
        "end",
      ],
    ],
  ])("follows a define's property from %s to the global of its name and back", (_, lines) => {
    let text = ["store a = 3", ...lines, "scene start", "  Holder has {outer(7)}.", "end", ""].join("\n");
    quiet(() => {
      const c = programCompiler({ [MAIN_URI]: text }, CONFIG);
      const shown = (program: { chunks?: ProgramRoot }) => {
        const { beats, errors } = storyBeats(new ProgramStory(program.chunks!));
        return { text: beats.map((beat) => beat.text.trim()), errors };
      };
      expect(shown(c.compile().program)).toEqual({ text: ["Holder has 7."], errors: [] });
      const edits: [string, string, string][] = [
        ["local a = v", "local z = v", "Holder has 3."],
        ["local z = v", "local a = v", "Holder has 7."],
      ];
      edits.forEach(([before, after, expected], n) => {
        const from = text.indexOf(before);
        text = update(c.compiler, text, n + 2, from, from + before.length, after);
        const { program } = c.compile();
        expect(shown(program), after).toEqual({ text: [expected], errors: [] });
        expect(divergence(surface(program), coldSurface(text)), after).toBeUndefined();
      });
    });
  });

  it.each([
    ["alone", "n = ...", "holder.n"],
    ["as a list item", "n = { ... }", "holder.n[1]"],
  ])("matches the cold compile when the function around a define's `...` %s stops taking it, and takes it again", (_, property, read) => {
    let text = [
      "function outer(...)",
      "  local a = 1",
      "  local b = 2",
      "  define holder {",
      "    m = 1",
      `    ${property}`,
      "  }",
      `  return ${read}`,
      "end",
      "scene start",
      "  Holder has {outer(7)}.",
      "end",
      "",
    ].join("\n");
    quiet(() => {
      const c = programCompiler({ [MAIN_URI]: text }, CONFIG);
      c.compile();
      [["outer(...)\n", "outer()\n"], ["outer()\n", "outer(...)\n"]].forEach(([before, after], n) => {
        const from = text.indexOf(before!);
        text = update(c.compiler, text, n + 2, from, from + before!.length, after!);
        expect(divergence(surface(c.compile().program), coldSurface(text)), after).toBeUndefined();
      });
    });
  });

  it("runs a define's method with the value its function captured, before and after an edit", () => {
    const text = [
      "function outer(k)",
      "  local doubled = k * 2",
      "  define holder {",
      "    function get() return doubled end",
      "  }",
      "  return holder",
      "end",
      "scene start",
      "  Opening line.",
      "  & local h = outer(4)",
      "  Holder says {h.get()}.",
      "end",
      "",
    ].join("\n");
    const shown = (program: { chunks?: ProgramRoot }) => {
      expect(!!program.chunks, "the compile built a program").toBe(true);
      const { beats, errors } = storyBeats(new ProgramStory(program.chunks!));
      return { text: beats.map((beat) => beat.text.trim()), errors };
    };
    quiet(() => {
      const c = programCompiler({ [MAIN_URI]: text }, CONFIG);
      expect(shown(c.compile().program)).toEqual({ text: ["Opening line.", "Holder says 8."], errors: [] });
      const from = text.indexOf("Opening line.");
      update(c.compiler, text, 2, from, from + "Opening line.".length, "Opening line, edited.");
      expect(shown(c.compile().program)).toEqual({ text: ["Opening line, edited.", "Holder says 8."], errors: [] });
    });
  });
});
