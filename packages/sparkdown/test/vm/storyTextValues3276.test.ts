import { describe, expect, test } from "vitest";
import { plainText, shownText, type StoryPart } from "../../src/display/storyParts";
import { runToStop, script, vmOf } from "./storyVmHarness";

const BOLD_OPEN = { kind: "tag", tag: { name: "b", argument: "1", level: 1, look: { "text-weight": "700" } } };
const BOLD_CLOSE = { kind: "tag", tag: { name: "b", closes: true } };

const lineOf = (...lines: string[]): { parts: readonly StoryPart[]; text: string } => {
  const { vm } = vmOf(script(...lines));
  vm.start({ kind: "flow", name: "main" });
  for (let guard = 0; guard < 100; guard += 1) {
    const stop = vm.run().stop;
    if (stop.kind === "beat") {
      const table = stop.beat.display[0] as { text?: readonly StoryPart[] } | undefined;
      const parts = table?.text ?? stop.beat.parts;
      return { parts, text: shownText(parts) };
    }
    if (stop.kind === "ended") break;
  }
  throw new Error("The story showed no line.");
};

const globalOf = (...lines: string[]) => {
  const { vm } = vmOf(script(...lines, "scene main", "  Hi.", "end"));
  return (name: string) => vm.global(name);
};

describe("a story-text literal is a value its operators read as story text (I-3276)", () => {
  test("its marks and tags compile to tag parts around its text", () => {
    expect(lineOf("store t = @`*Ace*`", "scene main", "  Hi {t}.", "end").parts).toEqual([
      { kind: "text", text: "Hi " },
      BOLD_OPEN,
      { kind: "text", text: "Ace" },
      BOLD_CLOSE,
      { kind: "text", text: "." },
    ]);
  });

  test("its interpolations are plain text, and > and -> are text", () => {
    expect(
      lineOf('store n = "*x*"', "store t = @`{n} > a -> b`", "scene main", "  {t}", "end").text,
    ).toBe("*x* > a -> b");
  });

  test("a backslash before a backtick writes the backtick", () => {
    expect(lineOf("store t = @`a \\` b`", "scene main", "  {t}", "end").text).toBe("a ` b");
  });

  test(".. joins story text with strings and numbers into story text", () => {
    const { parts } = lineOf('store t = @`*a*` .. " and " .. 2', "scene main", "  {t}", "end");
    expect(parts).toEqual([BOLD_OPEN, { kind: "text", text: "a" }, BOLD_CLOSE, { kind: "text", text: " and 2" }]);
  });

  test("..= joins onto a story-text value", () => {
    const { parts } = lineOf("store t = @`a`", "scene main", "  & t ..= @`*b*`", "  {t}", "end");
    expect(parts).toEqual([{ kind: "text", text: "a" }, BOLD_OPEN, { kind: "text", text: "b" }, BOLD_CLOSE]);
  });

  test("table.concat and :concat join story text with a separator", () => {
    const joined = [{ kind: "text", text: "a" }, BOLD_OPEN, { kind: "text", text: "," }, BOLD_CLOSE, { kind: "text", text: "b" }];
    expect(lineOf('store t = table.concat({"a", "b"}, @`*,*`)', "scene main", "  {t}", "end").parts).toEqual(joined);
    expect(lineOf('store list = {"a", "b"}', "store t = list:concat(@`*,*`)", "scene main", "  {t}", "end").parts).toEqual(joined);
  });

  test("table.concat and :concat with a story-text separator join no item and one item into story text", () => {
    const read = globalOf(
      "store none = table.concat({}, @`*,*`)",
      'store one = table.concat({"a"}, @`*,*`)',
      "store empty = {}",
      "store methodNone = empty:concat(@`*,*`)",
      'store only = {"a"}',
      "store methodOne = only:concat(@`*,*`)",
    );
    expect(read("none")).toEqual({ ok: true, value: [] });
    expect(read("one")).toEqual({ ok: true, value: [{ kind: "text", text: "a" }] });
    expect(read("methodNone")).toEqual({ ok: true, value: [] });
    expect(read("methodOne")).toEqual({ ok: true, value: [{ kind: "text", text: "a" }] });
  });

  test("table.concat and :concat over story text take a number separator and refuse a boolean, as over strings", () => {
    const read = globalOf(
      "store list = {@`a`, @`b`}",
      "store byFunction = table.concat(list, 0)",
      "store byMethod = list:concat(0)",
    );
    expect(read("byFunction")).toEqual({ ok: true, value: [{ kind: "text", text: "a0b" }] });
    expect(read("byMethod")).toEqual({ ok: true, value: [{ kind: "text", text: "a0b" }] });
    for (const call of ["table.concat(list, sep)", "list:concat(sep)"]) {
      const { vm } = vmOf(script("store list = {@`a`}", "scene main", "  & local sep: any = true", `  & local t = ${call}`, "  Hi.", "end"));
      vm.start({ kind: "flow", name: "main" });
      expect(vm.run().stop).toMatchObject({ kind: "ended", ending: "error" });
    }
  });

  test("== compares story text by its parts, and a string is never equal to it", () => {
    const read = globalOf(
      "store same = @`*a*` == @`*a*`",
      "store joined = (@`a` .. @`b`) == @`ab`",
      "store other = @`*a*` == @`/a/`",
      'store string = @`a` == "a"',
      'store unequal = @`a` ~= "a"',
    );
    expect(read("same")).toEqual({ ok: true, value: true });
    expect(read("joined")).toEqual({ ok: true, value: true });
    expect(read("other")).toEqual({ ok: true, value: false });
    expect(read("string")).toEqual({ ok: true, value: false });
    expect(read("unequal")).toEqual({ ok: true, value: true });
  });

  test("== compares the text story text shows, so an escaped character equals the same character joined in", () => {
    const read = globalOf(
      "store backtick = @`a \\` b` == (@`a ` .. \"`\" .. @` b`)",
      'store star = @`\\*a\\*` == (@`` .. "*a*")',
      'store angle = @`a \\<b` == (@`a ` .. "<b")',
      'store look = @`*a*` == (@`` .. "a")',
    );
    expect(read("backtick")).toEqual({ ok: true, value: true });
    expect(read("star")).toEqual({ ok: true, value: true });
    expect(read("angle")).toEqual({ ok: true, value: true });
    expect(read("look")).toEqual({ ok: true, value: false });
  });

  test("== and ~= between story text and a table say they differ", () => {
    const read = globalOf("store equal = @`a` == {}", "store table = {}", "store unequal = table ~= @`a`");
    expect(read("equal")).toEqual({ ok: true, value: false });
    expect(read("unequal")).toEqual({ ok: true, value: true });
  });

  test("# counts its shown text, and tostring, string.format and `{x}` give its shown text", () => {
    const read = globalOf(
      "store t = @`*Ace* <b>x</b> \\*`",
      "store length = #t",
      "store shown = tostring(t)",
      'store formatted = string.format("[%s]", t)',
      "store interpolated = `<{t}>`",
    );
    expect(read("length")).toEqual({ ok: true, value: 7 });
    expect(read("shown")).toEqual({ ok: true, value: "Ace x *" });
    expect(read("formatted")).toEqual({ ok: true, value: "[Ace x *]" });
    expect(read("interpolated")).toEqual({ ok: true, value: "<Ace x *>" });
  });

  test("print writes a story-text value's shown text", () => {
    expect(lineOf("store t = @`*Ace*`", "scene main", "  {print(t)}", "end").text).toBe("Ace");
  });

  test("type gives table", () => {
    expect(globalOf("store kind = type(@`a`)")("kind")).toEqual({ ok: true, value: "table" });
  });

  test("a literal nested in a literal's interpolation splices its parts", () => {
    expect(lineOf("store t = @`a {@`*b*`} c`", "scene main", "  {t}", "end").parts).toEqual([
      { kind: "text", text: "a " },
      BOLD_OPEN,
      { kind: "text", text: "b" },
      BOLD_CLOSE,
      { kind: "text", text: " c" },
    ]);
  });

  test("a literal's directive plays where the literal lands", () => {
    const { parts } = lineOf("store t = @`[[show portrait hero]]Hi`", "scene main", "  {t}", "end");
    expect(parts[0]).toMatchObject({ kind: "directive", directive: { kind: "image", control: "show", target: "portrait", assets: ["hero"] } });
    expect(plainText(parts)).toBe("Hi");
  });
});

describe("a story-text value crosses the surface and saves as plain data (I-3276)", () => {
  const SOURCE = script("store t = @`*Ace*`", "scene main", "  & t = t .. @`!`", "  Hi.", "  Bye.", "end");

  test("global gives its parts", () => {
    const { vm } = vmOf(SOURCE);
    expect(vm.global("t")).toEqual({
      ok: true,
      value: [BOLD_OPEN, { kind: "text", text: "Ace" }, BOLD_CLOSE],
    });
  });

  test("a tracked call takes a text argument and gives its story-text result as a text reference", () => {
    const { vm } = vmOf(script("function shout(x)", "  return x .. @`!`", "end", "scene main", "  Hi.", "  Bye.", "end"));
    vm.start({ kind: "flow", name: "main" });
    runToStop(vm, {}, ["beat"]);
    const ace = [BOLD_OPEN, { kind: "text", text: "Ace" }, BOLD_CLOSE] as const;
    expect(vm.callTracked("shout", [{ kind: "text", text: ace as unknown as StoryPart[] }])).toMatchObject({
      ok: true,
      values: [{ kind: "text", text: [...ace, { kind: "text", text: "!" }] }],
    });
  });

  test("saveValues writes it as a table keyed $parts, and applySaveValues reads it back as story text", () => {
    const { vm } = vmOf(SOURCE);
    vm.start({ kind: "flow", name: "main" });
    runToStop(vm, {}, ["beat"]);
    const { values } = vm.saveValues();
    expect(values.filter((value) => value.key.startsWith("store:t")).map((value) => value.key)).toEqual(["store:t"]);
    expect(values.find((value) => value.key === "store:t")?.value).toMatchObject({ entries: [{ key: "$parts" }] });
    const { vm: fresh } = vmOf(SOURCE);
    expect(fresh.applySaveValues(values)).toEqual({ skipped: [] });
    expect(fresh.global("t")).toEqual({
      ok: true,
      value: [BOLD_OPEN, { kind: "text", text: "Ace" }, BOLD_CLOSE, { kind: "text", text: "!" }],
    });
    expect(fresh.global("t")).toEqual(vm.global("t"));
  });

  test("a literal holding a directive with no clauses comes back as story text from saveValues", () => {
    const source = script("store look = @`[[show portrait hero]]Hi`", "scene main", "  {look}", "  Bye.", "end");
    const { vm } = vmOf(source);
    vm.start({ kind: "flow", name: "main" });
    runToStop(vm, {}, ["beat"]);
    const { vm: fresh } = vmOf(source);
    expect(fresh.applySaveValues(vm.saveValues().values)).toEqual({ skipped: [] });
    expect(fresh.global("look")).toEqual(vm.global("look"));
    expect(Array.isArray((fresh.global("look") as { value?: unknown }).value)).toBe(true);
  });

  test("toSave and loadSave keep it", () => {
    const { vm } = vmOf(SOURCE);
    vm.start({ kind: "flow", name: "main" });
    runToStop(vm, {}, ["beat"]);
    const save = vm.toSave("");
    if (!save.ok) throw new Error("no save");
    const { vm: fresh } = vmOf(SOURCE);
    expect(fresh.loadSave(save.save)).toMatchObject({ ok: true });
    expect(fresh.global("t")).toEqual(vm.global("t"));
  });
});
