import { describe, expect, it } from "vitest";
import { MAIN_URI, programCompiler } from "./programHarness";
import { coldSurface, CONFIG, divergence, quiet, surface, update } from "./incrementalOracleHarness";

describe("a closure reading a root local an edit declares, removes or wraps", () => {
  const edited = (text: string, edits: [find: string, deleted: number, insert: string][]) =>
    quiet(() => {
      const c = programCompiler({ [MAIN_URI]: text }, CONFIG);
      expect(c.compile().program.chunks).toBeDefined();
      let current = text;
      let version = 2;
      for (const [find, deleted, insert] of edits) {
        const offset = current.indexOf(find);
        expect(offset, find).toBeGreaterThanOrEqual(0);
        current = update(c.compiler, current, version++, offset, offset + deleted, insert);
        const program = c.compile().program;
        expect(program.chunks).toBeDefined();
        const diverged = divergence(surface(program), coldSurface(current));
        if (diverged) return diverged;
      }
      return "none";
    });

  const base =
    "& local x = 1\n& local g = function() return x end\n& local y = 2\nscene S\n  & local f = function() return x + y end\n  {f()}\nend\n";

  const own =
    "& local x = 1\nscene S\n  {x}\nend\n& local z = 2; local f = function() return z end\n& local h = function() local w = 3 return function() return w + z end end\n";

  it("matches a cold compile when a statement declaring the local its closure reads moves into a scene and back", () => {
    expect(
      edited(own, [
        ["end\n& local z", "end\n".length, ""],
        ["& local h", 0, "end\n"],
        ["end\n& local h", "end\n".length, ""],
        ["& local z", 0, "end\n"],
      ]),
    ).toBe("none");
  }, 60_000);

  it("matches a cold compile when a statement declaring the local its closure reads is wrapped in a do block", () => {
    expect(
      edited(own, [
        ["& local z", 0, "do\n"],
        ["& local h", 0, "end\n"],
        ["do\n", "do\n".length, ""],
        ["end\n& local h", "end\n".length, ""],
        ["& local z", 0, "if true then\n"],
        ["& local h", 0, "end\n"],
      ]),
    ).toBe("none");
  }, 60_000);

  it("matches a cold compile when the local a closure reads stops being a root declaration", () => {
    expect(
      edited(own, [
        ["& local z = 2; local f", "& local z = 2; local f".length, "& do local z = 2 end; local f"],
        ["& do local z = 2 end; local f", "& do local z = 2 end; local f".length, "& local z = 2; local f"],
      ]),
    ).toBe("none");
  }, 60_000);

  it("matches a cold compile when the root declaration the closure reads is removed and restored", () => {
    expect(edited(base, [["& local x = 1\n", "& local x = 1\n".length, ""], ["& local g", 0, "& local x = 1\n"]])).toBe("none");
  }, 60_000);

  it("matches a cold compile when the root declaration moves after the closure", () => {
    expect(
      edited(base, [
        ["& local y = 2\n", "& local y = 2\n".length, ""],
        ["scene S", 0, "& local y = 2\n"],
        ["& local y = 2\nscene", "& local y = 2\n".length, ""],
        ["& local g", 0, "& local y = 2\n"],
      ]),
    ).toBe("none");
  }, 60_000);

  it("matches a cold compile when a root closure and its local are wrapped in a do block and unwrapped", () => {
    expect(
      edited(base, [
        ["& local x = 1\n", 0, "do\n"],
        ["& local y = 2\n", 0, "end\n"],
        ["do\n", "do\n".length, ""],
        ["end\n& local y", "end\n".length, ""],
      ]),
    ).toBe("none");
  }, 60_000);

  it("matches a cold compile when a do block opens between the root declaration and its reading closure", () => {
    expect(
      edited(base, [
        ["& local g", 0, "do\n"],
        ["& local y = 2\n", 0, "end\n"],
        ["& local g", 0, "& local x = 3\n"],
        ["do\n", "do\n".length, ""],
        ["end\n& local y", "end\n".length, ""],
      ]),
    ).toBe("none");
  }, 60_000);
});
