import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { scanned, tagCode, writtenText } from "../../src/display/displayStyle";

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
    expect(strings.map((s) => writtenText(s))).toContain("A <b>word</b> here.");
  });

  test.each([
    ["A *word* here.", "A *word* here."],
    ["A <b=1>word</b> here.", "A *word* here."],
    ["A <b=1>word</B> here.", "A *word* here."],
    ["A <s>word</S> and <align=center>more</ALIGN>.", "A -word- and ^more^."],
    ["foo<s>bar</s>baz", "foo<s>bar</s>baz"],
    ["A <b=1> hello </b> now.", "A <b=1> hello </b> now."],
    ["A <i=1>x</i>y now.", "A <i=1>x</i>y now."],
    ["A *a <b=1>b</b> c* d.", "A *a <b=1>b</b> c* d."],
    ["A <b=2>open to the end", "A **open to the end"],
    ["A <color=red>-word-</color> here.", "A <color=red>-word-</color> here."],
    ["A /<b>word</b>/ here.", "A /<b>word</b>/ here."],
    ["A *<b>word</b>* here.", "A *<b>word</b>* here."],
    ["A <b=1> open to the end", "A <b=1> open to the end"],
    ["A word <b=1>", "A word <b=1>"],
    ["A <b=1>5* or more</b> here.", "A <b=1>5* or more</b> here."],
    ["A <s>foo- bar</s> here.", "A <s>foo- bar</s> here."],
    ["A <i=1>a/ b</i> here.", "A <i=1>a/ b</i> here."],
    ["A <b=1>5 * 6</b> here.", "A *5 * 6* here."],
    ["A *<b=1>word</b>* here.", "A *<b=1>word</b>* here."],
    ["A <b=1><i=1>b</i>* c</b>", "A <b=1>/b/* c</b>"],
    ["A <b=1><i=1>* b</b>", "A <b=1><i=1>* b</b>"],
    ["A <b=1>x*²</b>", "A <b=1>x*²</b>"],
    ["A <b=1>a <i=1>b</b> c</i>", "A <b=1>a /b</b> c/"],
    ["A *hello \\* world* here.", "A *hello \\* world* here."],
    ["A *hello `5*` world* here.", "A *hello `5*` world* here."],
    ["A <b=1>a\\/* b</b> here.", "A <b=1>a\\/* b</b> here."],
    ["A <b=1><i=1>a</b> b</i>", "A <b=1>/a</b> b/"],
    ["A /<b=1> word </b>/ here.", "A /<b=1> word </b>/ here."],
  ])("a tag in a mark's form is written as its marks only where they read back as its span: %s", (body, written) => {
    expect(texts(body).map((s) => writtenText(s))).toContain(written);
  });

  test("an inserted value right after a run of marks is the value's text, not a closer", () => {
    expect(writtenText(`A ${tagCode("b=1")}hello **${scanned("5* ")} world${tagCode("/b")}`)).toBe("A *hello **5*  world*");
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
  ])("%s", (tag, message) => {
    expect(strengthWarnings(`A ${tag}word here.`)).toEqual([{ message, severity: 2 }]);
  });

  test.each(["<b>", "<b=0>", "<i=2>", "<u=1.5>", "<wavy>", "<wavy=2>", "<shaky=0.5>"])(
    "%s takes its strength without a warning",
    (tag) => {
      expect(strengthWarnings(`A ${tag}word here.`)).toEqual([]);
      expect(tagWarnings(`A ${tag}word here.`)).toEqual([]);
    },
  );
});
