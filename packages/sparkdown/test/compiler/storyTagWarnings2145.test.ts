import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { writtenParts, type StoryPart } from "../../src/display/storyParts";
import storyTags from "../../src/compiler/validators/statement/storyTags.diagnostics";
import { flowListings } from "../programListing";
import { vmOf } from "../vm/storyVmHarness";
import { coded, reportText } from "../reportText";

const URI = "inmemory:///main.sd";

function compile(source: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
    ],
  });
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

const shownParts = (source: string): readonly StoryPart[] => {
  const { vm } = vmOf(source);
  vm.start({ kind: "flow", name: "main" });
  for (let guard = 0; guard < 20; guard += 1) {
    const stop = vm.run().stop;
    if (stop.kind === "choices") return stop.choices[0]?.parts ?? [];
    if (stop.kind === "beat") {
      const table = stop.beat.display[0] as { text?: readonly StoryPart[] } | undefined;
      return table?.text ?? stop.beat.parts;
    }
    if (stop.kind === "ended") return stop.last?.parts ?? [];
  }
  return [];
};

const tagWarnings = (body: string) => {
  const source = `scene main\n  ${body}\nend\n`;
  return (compile(source).diagnostics?.[URI] ?? [])
    .filter((d) => Object.hasOwn(storyTags, String(d.code)))
    .map((d) => ({
      code: d.code,
      values: d.data?.values,
      severity: d.severity,
      text: body.slice(d.range.start.character - 2, d.range.end.character - 2),
    }));
};

describe("an unknown tag gets a warning that names it (#2145, #193 decision 11)", () => {
  test("<b2> in a story line", () => {
    expect(tagWarnings("A <b2>word</b2> here.")).toEqual([
      {
        code: "unknown-tag",
        values: { tag: "b2" },
        severity: 2,
        text: "<b2>",
      },
      {
        code: "unknown-tag",
        values: { tag: "/b2" },
        severity: 2,
        text: "</b2>",
      },
    ]);
  });

  test("a tag written with a colon is told the equals form (#2391)", () => {
    expect(tagWarnings("A <speed:0.5>word here.").map(({ code, values }) => ({ code, values }))).toEqual([
      { code: "colon-before-tag-value", values: { tag: "speed:0.5", tag_equals: "speed=0.5" } },
    ]);
    expect(tagWarnings("A <color:red>word</color>.").map(({ code, values }) => ({ code, values }))).toEqual([
      { code: "colon-before-tag-value", values: { tag: "color:red", tag_equals: "color=red" } },
    ]);
  });

  test("a tag written with spaces around its colon is told the equals form (#2391)", () => {
    expect(tagWarnings("MIA:\n    Go <speed : 0.5>slow <wait :1>now.").map(({ code, values }) => ({ code, values }))).toEqual([
      { code: "colon-before-tag-value", values: { tag: "speed : 0.5", tag_equals: "speed = 0.5" } },
      { code: "colon-before-tag-value", values: { tag: "wait :1", tag_equals: "wait =1" } },
    ]);
  });

  test("an unknown tag written with a colon gets no equals hint (#2391)", () => {
    expect(tagWarnings("A <b2:x>word here.").map(({ code, values }) => ({ code, values }))).toEqual([
      { code: "unknown-tag", values: { tag: "b2:x" } },
    ]);
  });

  test.each([
    "A <b>word</b> here.",
    "A <B>word</B> here.",
    "A <color=red>word</color> here.",
    "Go <speed=0.5>slow<wait=1> <p=2>high<w> <!>hidden</!> now.",
    "A<br> b <sub>c</sub> <sup>d</sup>",
    "Speed<speed=2> up</speed>.",
  ])("no warning for the known tags in %s", (body) => {
    expect(tagWarnings(body)).toEqual([]);
  });

  test("in a dialogue line, a choice line and a span", () => {
    expect(tagWarnings("NOVA: Hi <x>there").map((w) => w.text)).toEqual(["<x>"]);
    expect(
      tagWarnings("choose\n    + Go <y>far [<z>a] now\n      Done.\n  end").map(({ code, values }) => ({ code, values })),
    ).toEqual([
      { code: "unknown-tag", values: { tag: "y" } },
      { code: "unknown-tag", values: { tag: "z" } },
    ]);
    expect(tagWarnings("A *b <q>c* d").map((w) => w.text)).toEqual(["<q>"]);
  });
});

describe("the compiler carries a tag in the line's text, not as written (#2145)", () => {
  const texts = (body: string) => {
    const program = compile(`scene main\n  ${body}\nend\n`);
    const strings: string[] = [];
    const seen = new Set<unknown>();
    const visit = (value: unknown) => {
      if (typeof value === "string") strings.push(value);
      else if (value && typeof value === "object" && !ArrayBuffer.isView(value) && !seen.has(value)) {
        seen.add(value);
        Object.values(value).forEach(visit);
      }
    };
    visit(program);
    return strings;
  };

  test("no compiled string holds the tag's brackets, and the written text is the source", () => {
    const strings = texts("A <b>word</b> here.");
    expect(strings.filter((s) => s.includes("<b>"))).toEqual([]);
    expect(writtenParts(shownParts("scene main\n  A <b>word</b> here.\nend\n"))).toBe("A <b>word</b> here.");
  });
});

describe("written text writes every tag as a tag and compiles back to the same program (#3274)", () => {
  const scriptOf = (line: string) =>
    line.startsWith("+ ") ? `scene main\n  choose\n    ${line}\n      Done.\n  end\nend\n` : `scene main\n  ${line}\nend\n`;
  const compiled = (line: string) => {
    const program = compile(scriptOf(line));
    return {
      strings: [...(program.chunks?.table.strings ?? [])],
      listing: [...flowListings(program.chunks)],
    };
  };

  test.each([
    ["A *word* here.", "A <b=1>word</b> here."],
    ["A **word** and /it/ and _under_ here.", "A <b=2>word</b> and <i=1>it</i> and <u=1>under</u> here."],
    ["A ~~wave~~ and ::shake:: and -s- and ^c^", "A <wavy=1>wave</wavy> and <shaky=1>shake</shaky> and <s>s</s> and <align=center>c</align>"],
    ["A -one- and --two-- here.", "A <s>one</s> and <s=2>two</s> here."],
    ["A **open to the end", "A **open to the end"],
    ["A <b=1>word</b> here.", "A <b=1>word</b> here."],
    ["foo<s>bar</s>baz", "foo<s>bar</s>baz"],
    ["A <color=red>-word-</color> here.", "A <color=red><s>word</s></color> here."],
    ["A *hello \\* world* here.", "A <b=1>hello \\* world</b> here."],
    ["A \\*b\\* c.", "A \\*b\\* c."],
    ["A <b=1>a\\/* b</b> here.", "A <b=1>a\\/* b</b> here."],
    ["A *hello `5*` world* here.", "A <b=1>hello `5*` world</b> here."],
    ["A <b=1>5* or more</b> here.", "A <b=1>5* or more</b> here."],
    ["A <b=1>a <i=1>b</b> c</i>", "A <b=1>a <i=1>b</b> c</i>"],
    ["A <b=1><i=1>a</b> b</i>", "A <b=1><i=1>a</b> b</i>"],
    ["A *a <b=1>b</b> c* d.", "A <b=1>a <b=1>b</b> c</b> d."],
    ["+ Go <b=1>a > b</b> now", "Go <b=1>a > b</b> now"],
    ["+ A <b=1>a > b</b>", "A <b=1>a > b</b>"],
    ["+ Go *a > b* now", "Go *a > b* now"],
  ])("%s", (line, written) => {
    const program = compiled(line);
    expect(writtenParts(shownParts(scriptOf(line)))).toBe(written);
    expect(compiled(line.startsWith("+ ") ? `+ ${written}` : written)).toEqual(program);
  });

  test.each([
    ["A *x {1+1}* y.", "A <b=1>x {1+1}</b> y.", ["A <b=1>x ", "</b> y."]],
    ['A *hello {"5* "} world*', 'A <b=1>hello {"5* "} world</b>', ["A <b=1>hello ", " world</b>"]],
    ['A **{"x"}** y', 'A <b=2>{"x"}</b> y', ["A <b=2>", "</b> y"]],
    ['A *x*{"5"}* y', 'A <b=1>x</b>{"5"}* y', ["A <b=1>x</b>", "* y"]],
    ["+ Go *a* [b] c", "+ Go <b=1>a</b> [b] c", ["Go <b=1>a</b> "]],
  ])("%s, whose text is written in pieces", (line, written, pieces) => {
    const program = compiled(line);
    const shown = writtenParts(shownParts(scriptOf(line)));
    for (const piece of pieces) expect(shown).toContain(piece);
    expect(compiled(written)).toEqual(program);
  });

  test.each([
    ['A *hello x** {"5* "} world*', ["A <b=1>hello x** ", " world</b>"]],
    ["A *hello x** world*", ["A <b=1>hello x** world</b>"]],
    ["A _a b__, c_", ["A <u=1>a b__, c</u>"]],
  ])("a run of a span's own mark inside it is written as the text it is: %s", (line, pieces) => {
    const written = writtenParts(shownParts(scriptOf(line)));
    for (const piece of pieces) expect(written).toContain(piece);
  });
});

describe("a stress or effect tag's strength out of range gets a warning and its default (#3274)", () => {
  const strengthWarnings = (body: string) => {
    const source = `scene main\n  ${body}\nend\n`;
    return (compile(source).diagnostics?.[URI] ?? [])
      .filter((d) => d.code === "low-tag-level" || d.code === "zero-tag-level")
      .map((d) => ({ message: reportText(d), severity: d.severity }));
  };

  test.each([
    ["<u=abc>", coded("low-tag-level", { tag: "u", least: 0, value: "abc", fallback: 0 })],
    ["<b=-1>", coded("low-tag-level", { tag: "b", least: 0, value: "-1", fallback: 0 })],
    ["<i=Infinity>", coded("low-tag-level", { tag: "i", least: 0, value: "Infinity", fallback: 0 })],
    ["<wavy=0>", coded("zero-tag-level", { tag: "wavy", least: 0, value: "0", fallback: 1 })],
    ["<shaky=-2>", coded("zero-tag-level", { tag: "shaky", least: 0, value: "-2", fallback: 1 })],
    ["<shaky=x>", coded("zero-tag-level", { tag: "shaky", least: 0, value: "x", fallback: 1 })],
    ["<s=abc>", coded("low-tag-level", { tag: "s", least: 0, value: "abc", fallback: 1 })],
    ["<s=-1>", coded("low-tag-level", { tag: "s", least: 0, value: "-1", fallback: 1 })],
  ])("%s", (tag, message) => {
    expect(strengthWarnings(`A ${tag}word here.`)).toEqual([{ message, severity: 2 }]);
  });

  test.each(["<b>", "<b=0>", "<i=2>", "<u=1.5>", "<s>", "<s=0>", "<s=2>", "<wavy>", "<wavy=2>", "<shaky=0.5>"])(
    "%s takes its strength without a warning",
    (tag) => {
      expect(strengthWarnings(`A ${tag}word here.`)).toEqual([]);
      expect(tagWarnings(`A ${tag}word here.`)).toEqual([]);
    },
  );
});
