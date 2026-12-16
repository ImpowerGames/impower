import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { writtenParts, type StoryPart } from "../../src/display/storyParts";
import { flowListings } from "../programListing";
import { vmOf } from "../vm/storyVmHarness";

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
  const lineStart = source.indexOf(body);
  return (compile(source).diagnostics?.[URI] ?? [])
    .filter((d: any) => String(d.message?.value ?? d.message).includes("tag `<"))
    .map((d: any) => ({
      message: String(d.message?.value ?? d.message),
      severity: d.severity,
      text: body.slice(d.range.start.character - 2, d.range.end.character - 2),
      line: d.range.start.line,
      lineStart,
    }))
    .map(({ message, severity, text }) => ({ message, severity, text }));
};

describe("an unknown tag gets a warning that names it (#2145, #193 decision 11)", () => {
  test("<b2> in a story line", () => {
    expect(tagWarnings("A <b2>word</b2> here.")).toEqual([
      {
        message: "Unknown tag `<b2>`; the player removes it from the text and does nothing else",
        severity: 2,
        text: "<b2>",
      },
      {
        message: "Unknown tag `</b2>`; the player removes it from the text and does nothing else",
        severity: 2,
        text: "</b2>",
      },
    ]);
  });

  test("a tag written with a colon is told the equals form (#2391)", () => {
    expect(tagWarnings("A <speed:0.5>word here.").map((w) => w.message)).toEqual([
      "Unknown tag `<speed:0.5>`; the player removes it from the text and does nothing else\n> A tag's value follows an equals sign: `<speed=0.5>`",
    ]);
    expect(tagWarnings("A <color:red>word</color>.").map((w) => w.message)).toEqual([
      "Unknown tag `<color:red>`; the player removes it from the text and does nothing else\n> A tag's value follows an equals sign: `<color=red>`",
    ]);
  });

  test("a tag written with spaces around its colon is told the equals form (#2391)", () => {
    expect(tagWarnings("MIA:\n    Go <speed : 0.5>slow <wait :1>now.").map((w) => w.message)).toEqual([
      "Unknown tag `<speed : 0.5>`; the player removes it from the text and does nothing else\n> A tag's value follows an equals sign: `<speed = 0.5>`",
      "Unknown tag `<wait :1>`; the player removes it from the text and does nothing else\n> A tag's value follows an equals sign: `<wait =1>`",
    ]);
  });

  test("an unknown tag written with a colon gets no equals hint (#2391)", () => {
    expect(tagWarnings("A <b2:x>word here.").map((w) => w.message)).toEqual([
      "Unknown tag `<b2:x>`; the player removes it from the text and does nothing else",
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
      tagWarnings("choose\n    + Go <y>far [<z>a] now\n      Done.\n  end").map((w) => w.message),
    ).toEqual([
      "Unknown tag `<y>`; the player removes it from the text and does nothing else",
      "Unknown tag `<z>`; the player removes it from the text and does nothing else",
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
    const shown = writtenParts(shownParts(scriptOf(line)).filter((run) => run.kind !== "value"));
    for (const piece of pieces) expect(shown).toContain(piece);
    expect(compiled(written)).toEqual(program);
  });

  test.each([
    ['A *hello x** {"5* "} world*', ["A <b=1>hello x** ", " world</b>"]],
    ["A *hello x** world*", ["A <b=1>hello x** world</b>"]],
    ["A /a b//, c/", ["A <i=1>a b//, c</i>"]],
  ])("a run of a span's own mark inside it is written as the text it is: %s", (line, pieces) => {
    const written = writtenParts(shownParts(scriptOf(line)).filter((run) => run.kind !== "value"));
    for (const piece of pieces) expect(written).toContain(piece);
  });
});

describe("a stress or effect tag's strength out of range gets a warning and its default (#3274)", () => {
  const strengthWarnings = (body: string) => {
    const source = `scene main\n  ${body}\nend\n`;
    return (compile(source).diagnostics?.[URI] ?? [])
      .filter((d: any) => String(d.message?.value ?? d.message).includes("takes a number"))
      .map((d: any) => ({ message: String(d.message?.value ?? d.message), severity: d.severity }));
  };

  test.each([
    ["<u=abc>", "`<u>` takes a number of at least 0, not `abc`; the player uses 0"],
    ["<b=-1>", "`<b>` takes a number of at least 0, not `-1`; the player uses 0"],
    ["<i=Infinity>", "`<i>` takes a number of at least 0, not `Infinity`; the player uses 0"],
    ["<wavy=0>", "`<wavy>` takes a number greater than 0, not `0`; the player uses 1"],
    ["<shaky=-2>", "`<shaky>` takes a number greater than 0, not `-2`; the player uses 1"],
    ["<shaky=x>", "`<shaky>` takes a number greater than 0, not `x`; the player uses 1"],
    ["<s=abc>", "`<s>` takes a number of at least 0, not `abc`; the player uses 1"],
    ["<s=-1>", "`<s>` takes a number of at least 0, not `-1`; the player uses 1"],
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
