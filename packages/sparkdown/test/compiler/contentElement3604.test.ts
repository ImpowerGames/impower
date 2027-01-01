import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { layoutStreams, chooseTemplate } from "../../src/compiler/syntax/layoutStreams";
import { holdsElement, holdsLine, variantLayoutKinds, variantLayouts, type LineLabels } from "../../src/compiler/syntax/variantLayouts";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { guideExamples, withChapterLayouts } from "./guideExamples";

const URI = "file:///main.sd";

const START = "\nscene start\n  Hello.\nend\n";

const compile = (text: string): SparkProgram => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler.compile({ textDocument: { uri: URI } }).program;
};

interface Found {
  code: unknown;
  at: string;
  values: unknown;
}

const found = (text: string, program: SparkProgram = compile(text)): Found[] => {
  const lines = text.split("\n");
  return (program.diagnostics?.[URI] ?? []).map(({ range: { start, end }, code, data }) => ({
    code,
    at: `${start.line + 1} ${lines[start.line]!.slice(start.character, start.line === end.line ? end.character : undefined)}`,
    values: (data as { values?: unknown } | undefined)?.values,
  }));
};

const KINDS = ["dialogue", "action", "title", "note", "textbox", "phone"];

const taken = (source: string, layout: string, line: LineLabels = {}): string[] => {
  const { sparkle } = compile(source + START);
  return KINDS.filter((kind) => holdsLine(sparkle, layout, kind, line));
};

describe("a content takes the lines of one kind (I-3604)", () => {
  test("the kind its own #kind names", () => {
    expect(taken("layout phone {\n  content #kind=dialogue { text }\n}\n", "phone")).toEqual(["dialogue"]);
    expect(taken("layout phone {\n  content.dialogue.wide #kind=action { text }\n}\n", "phone")).toEqual(["action"]);
  });

  test("the kind of the template around it, when it writes none", () => {
    const source = (inside: string) => `layout phone {
  thread {
    stream {
      template.bubble #kind=dialogue {
        frame { ${inside} }
      }
    }
  }
}
`;
    expect(taken(source("content { text }"), "phone")).toEqual(["dialogue"]);
    expect(taken(source("content #kind=action { text }"), "phone")).toEqual(["dialogue", "action"]);
  });

  test("the name of the layout, when neither writes one", () => {
    expect(taken("layout note {\n  box { content { text } }\n}\n", "note")).toEqual(["note"]);
    expect(taken("layout note {\n  stream {\n    template.bubble { content { text } }\n  }\n}\n", "note")).toEqual(["note"]);
  });

  test("the layout it is written in, though that layout lists others in its slot", () => {
    const source = (kind: string) =>
      `replace layout textbox {\n  content${kind} { text }\n  slot { dialogue | action }\n}\n`;
    expect(taken(source(""), "textbox")).toEqual(["textbox"]);
    expect(taken(source(" #kind=dialogue"), "textbox")).toEqual(["dialogue"]);
  });

  test("the layout, template and use that a component is placed in", () => {
    const component = "component said {\n  content { text }\n}\n\n";
    expect(taken(`${component}layout note {\n  said\n}\n`, "note")).toEqual(["note"]);
    expect(taken(`${component}layout phone {\n  said #kind=action\n}\n`, "phone")).toEqual(["action"]);
    expect(
      taken(`${component}layout phone {\n  stream {\n    template #kind=title { said }\n  }\n}\n`, "phone"),
    ).toEqual(["title"]);
    const streamed = "component thread {\n  stream {\n    template.bubble { slot }\n  }\n}\n\n";
    expect(taken(`${streamed}layout note {\n  thread { content { text } }\n}\n`, "note")).toEqual(["note"]);
    const framed = "component thread {\n  stream {\n    template.bubble #kind=dialogue { slot }\n  }\n}\n\n";
    expect(taken(`${framed}layout note {\n  thread { content { text } }\n}\n`, "note")).toEqual(["dialogue"]);
  });

  test("never the kind that a class or the name of a component names", () => {
    const source = "component dialogue {\n  content #kind=action { text }\n}\n\nlayout phone {\n  dialogue\n}\n";
    expect(taken(source, "phone")).toEqual(["action"]);
    expect(taken("layout phone {\n  content.dialogue { text }\n}\n", "phone")).toEqual(["phone"]);
  });

  test("limited to a variant or a speaker as an element named after the kind is", () => {
    const source = "layout phone {\n  content #kind=dialogue #variant=receive { text }\n}\n";
    expect(taken(source, "phone")).toEqual([]);
    expect(taken(source, "phone", { variant: "receive" })).toEqual(["dialogue"]);
    const { sparkle } = compile(source + START);
    expect(variantLayoutKinds(sparkle, "phone", "receive")).toEqual(["dialogue"]);
    const kindless = "layout note {\n  content #variant=receive { text }\n}\n";
    expect(variantLayoutKinds(compile(kindless + START).sparkle, "note", "receive")).toEqual(["note"]);
  });

  test("a template that names a kind takes its lines like one that carries it as a class", () => {
    const { sparkle } = compile(`layout phone {
  stream {
    template.plain #kind=action { text }
    template #kind=dialogue #variant=receive { text }
    template #kind=dialogue { content { text } }
  }
}
${START}`);
    const [stream] = layoutStreams(sparkle, "phone");
    const chosen = (kind: string, line: LineLabels = {}) => chooseTemplate(stream!, [kind], line);
    expect([chosen("action"), chosen("dialogue", { variant: "receive" }), chosen("dialogue"), chosen("title")]).toEqual([0, 1, 2, -1]);
  });

  test("a content counts as an element of its kind and never as one named content", () => {
    const { sparkle } = compile(`layout note {\n  content { text }\n}\n${START}`);
    expect(holdsElement(sparkle, "note", new Set(["note"]))).toBe(true);
    expect(holdsElement(sparkle, "note", new Set(["content"]))).toBe(false);
  });
});

describe("the guide's examples of content (I-3604)", () => {
  const examples = ["Layouts.md", "Streams.md", "Variants.md"].flatMap((chapter) => {
    const all = guideExamples(chapter);
    const codes = all.map(({ code }) => code);
    return all.filter(({ code }) => /^\s*content\b/m.test(code)).map((example) => ({ ...example, code: withChapterLayouts(example.code, codes) }));
  });

  test("are read", () => {
    expect(examples.length).toBeGreaterThanOrEqual(5);
  });

  test.each(examples.map(({ chapter, line, code }) => [`${chapter}:${line}`, code] as const))("%s compiles without a warning", (_at, code) => {
    const people = ["RAFFLES", "BUNNY", "MIA", "SAM"]
      .filter((name) => !code.includes(`define character.${name}`))
      .map((name) => `define character.${name} {\n  name = "${name}"\n}\n\n`)
      .join("");
    const pictures = code.includes('"ui_box') ? 'define image.ui_box { src = "https://example.com/ui_box.svg" }\n\n' : "";
    expect(found(`${people}${pictures}${code}${/^scene /m.test(code) ? "" : START}`)).toEqual([]);
  });
});

describe("the layouts limited to a variant stand in one order (I-3604)", () => {
  const DUEL = "layout duel {\n  content #kind=dialogue #variant=left { text }\n}\n";

  test("an author's own layout comes before the built-in one", () => {
    expect(variantLayouts(compile(DUEL + START).sparkle, "dialogue", "left")).toEqual(["duel", "exchange"]);
  });

  test("an author's layout that replaces a built-in one keeps the built-in one's place", () => {
    const source = `replace layout exchange {\n  content #kind=dialogue #variant=left { text }\n}\n\n${DUEL}${START}`;
    expect(variantLayouts(compile(source).sparkle, "dialogue", "left")).toEqual(["duel", "exchange"]);
  });
});

describe("what a content cannot do is marked where it is written (I-3604)", () => {
  test("#kind on another element", () => {
    const source = `component said {
  content { text }
}

component framed {
  box { content { text } }
}

layout phone {
  box #kind=dialogue { content #kind=dialogue { text } }
  said #kind=dialogue
  framed #kind=dialogue
  stream {
    template #kind=action { text }
  }
}
${START}`;
    expect(found(source)).toEqual([
      { code: "kind-prop-place", at: "10 #kind=dialogue" },
      { code: "kind-prop-place", at: "12 #kind=dialogue" },
    ]);
  });

  test("a #kind that is no written name", () => {
    const source = `store shown = "dialogue"

layout phone {
  content #kind={shown} { text }
  content #kind="" { text }
  content #kind="dialogue" { text }
  content #kind=dialogue,action { text }
  content #kind= #variant=left { text }
  content #kind { text }
  content #kind=my-note { text }
}
${START}`;
    expect(found(source).map(({ code, at }) => `${code} ${at}`)).toEqual([
      "kind-prop-value 4 #kind={shown}",
      `kind-prop-value 5 #kind=""`,
      "kind-prop-value 7 #kind=dialogue,action",
      "kind-prop-value 8 #kind= #variant=left",
      "kind-prop-value 9 #kind",
    ]);
    expect(taken(source, "phone")).toEqual(["dialogue", "phone"]);
    expect(holdsLine(compile(source).sparkle, "phone", "my-note", {})).toBe(true);
  });

  test("but not #kind on a cast's template, which takes lines as a stream's does", () => {
    const cast = (kind: string) =>
      found(`layout phone {\n  cast {\n    template.actor #kind=${kind} { text }\n  }\n}\n${START}`).map(({ code }) => code);
    expect(cast("dialogue")).toEqual([]);
    expect(cast("dialogue,action")).toEqual(["kind-prop-value"]);
  });

  test("a line written to no element and to no content of that kind", () => {
    const line = "\nscene start\n  @note: Remember.\nend\n";
    expect(found(line)).toEqual([{ code: "undeclared-line-target", at: "3 note", values: { target: "note" } }]);
    expect(found(`layout note {\n  content { text }\n}\n${line}`)).toEqual([]);
    expect(found(`layout phone {\n  content #kind=note { text }\n}\n${line}`)).toEqual([]);
    expect(found(`layout phone {\n  stream {\n    template #kind=note { text }\n  }\n}\n${line}`)).toEqual([]);
    expect(found(`component said {\n  content { text }\n}\n\nlayout note {\n  said\n}\n${line}`)).toEqual([]);
    expect(found(`layout phone {\n  content { text }\n}\n${line}`).map(({ code }) => code)).toEqual(["undeclared-line-target"]);
  });

  test("a line to a part of a built-in layout that shows no line, unless an author's element has the name", () => {
    const line = (target: string) => `\nscene start\n  @${target}: Remember.\nend\n`;
    const marks = (source: string) => found(source).map(({ code }) => code);
    for (const part of ["background", "body", "bubble", "name", "note", "page", "row"]) {
      expect(marks(line(part)), part).toEqual(["undeclared-line-target"]);
      expect(marks(`layout memo {\n  ${part} { text }\n}\n${line(part)}`), part).toEqual([]);
    }
    for (const part of ["choice", "endmark", "speakername", "speakerparen"]) {
      expect(marks(line(part)), part).toEqual([]);
    }
    for (const part of ["content", "contnt", "chat.bubble", "thread", "lines"]) {
      expect(marks(line(part)), part).toEqual(["undeclared-line-target"]);
    }
    expect(marks(line("dialogue.speakername"))).toEqual(["path-as-line-target"]);
  });

  test("a name that an author's element has as a class is explained by that element, not by a built-in one of the class", () => {
    const reported = (source: string) => found(source).map(({ code, values }) => [code, values]);
    for (const [written, alone, explained] of [
      ["@thread: Remember.", "undeclared-line-target", "class-as-line-target"],
      ["Hello. (write thread Hi.)", "unknown-write-target", "class-as-write-target"],
    ]) {
      const scene = `scene start\n  ${written}\nend\n`;
      expect(reported(scene), written).toEqual([[alone, { target: "thread" }]]);
      expect(reported(`layout memo {\n  box.thread { text }\n}\n\n${scene}`), written).toEqual([[explained, { target: "thread", element: "box.thread" }]]);
    }
  });

  test("a template takes no line when neither it nor a content in it names a written kind", () => {
    const templated = (layout: string, template: string) =>
      found(`layout ${layout} {\n  stream {\n    ${template}\n  }\n}\n${START}`).map(({ code }) => code);
    expect(templated("phone", "template.bubble { content { text } }")).toEqual(["template-kind"]);
    expect(templated("phone", "template.bubble #kind=dialogue { content { text } }")).toEqual([]);
    expect(templated("phone", "template.bubble { content #kind=dialogue { text } }")).toEqual([]);
  });

  test("a component named content", () => {
    const source = `component content {\n  box { text }\n}\n\nlayout note {\n  content { text }\n}\n${START}`;
    expect(found(source)).toEqual([{ code: "declared-name-of-keyword", at: "1 content", values: { kind: "component", name: "content" } }]);
    expect(taken(source, "note")).toEqual(["note"]);
  });

  test("no direct write to a kind that a content takes, whatever names it", () => {
    const line = "\nscene start\n  Hello. (write note Hi.) (write memo Hi.)\nend\n";
    const source = `component said {\n  content { text }\n}\n\nlayout note {\n  said\n}\n\nlayout phone {\n  content #kind=memo { text }\n}\n`;
    expect(found(source + line)).toEqual([]);
    expect(found(`layout phone {\n  said\n}\n${line}`).length).toBeGreaterThan(0);
  });

  test("two of an author's layouts limited to one word, and not one beside a built-in", () => {
    const DUEL = "layout duel {\n  content #kind=dialogue #variant=left { text }\n}\n";
    const codes = (source: string) => found(source + START).map(({ code, at }) => `${code} ${at}`).sort();
    expect(codes(DUEL)).toEqual([]);
    expect(codes("layout phone {\n  content #kind=dialogue #variant=receive { text }\n}\n")).toEqual([]);
    expect(codes(`${DUEL}\nlayout pair {\n  content #kind=dialogue #variant=left { text }\n}\n`)).toEqual([
      "variant-layouts 2 #variant=left",
      "variant-layouts 6 #variant=left",
    ]);
    expect(codes(`${DUEL}\nreplace layout exchange {\n  content #kind=dialogue #variant=left { text }\n}\n`)).toEqual([
      "variant-layouts 2 #variant=left",
      "variant-layouts 6 #variant=left",
    ]);
  });
});

describe("the marks after an edit are those of a fresh compile (I-3604)", () => {
  const SOURCE = `scene start
  @note: Remember.
  Hello. (write memo Hi.)
end

component said {
  content { text }
}

layout phone {
  said #kind=note
  box { content #kind=memo #variant=left { text } }
}

layout duel {
  content #kind=dialogue #variant=left { text }
}
`;

  const EDITS: readonly (readonly [name: string, before: string, after: string])[] = [
    ["a kind is renamed", "said #kind=note", "said #kind=title"],
    ["it is named back", "said #kind=title", "said #kind=note"],
    ["the component stops holding a content", "  content { text }\n", "  box { text }\n"],
    ["it holds one again", "  box { text }\n", "  content { text }\n"],
    ["the story above gains a line", "  Hello.", "  Good morning.\n  Hello."],
    ["a second layout is limited to the word", "#kind=memo #variant", "#kind=dialogue #variant"],
    ["#kind moves to the box", "box { content #kind=dialogue #variant=left", "box #kind=memo { content #variant=left"],
    ["a kind becomes an expression", "content #kind=dialogue", "content #kind={shown}"],
    ["the component takes the name content", "component said", "component content"],
    ["the layout takes the name of the line", "layout duel", "layout note"],
  ];

  test("through a run of edits", () => {
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: SOURCE, version: 1, languageId: "sparkdown" }],
    } as never);
    let text = SOURCE;
    const marks = () => found(text, compiler.compile({ textDocument: { uri: URI } }).program);
    expect(marks()).toEqual([]);
    const seen = EDITS.map(([name, before, after], index) => {
      const from = text.indexOf(before);
      expect(from, name).toBeGreaterThanOrEqual(0);
      const position = (offset: number) => {
        const above = text.slice(0, offset).split("\n");
        return { line: above.length - 1, character: above.at(-1)!.length };
      };
      const range = { start: position(from), end: position(from + before.length) };
      compiler.updateDocument({ textDocument: { uri: URI, version: index + 2 }, contentChanges: [{ range, text: after }] });
      text = text.slice(0, from) + after + text.slice(from + before.length);
      const edited = marks();
      expect(edited, name).toEqual(found(text));
      return edited.map(({ code }) => code);
    });
    expect(seen).toEqual([
      ["undeclared-line-target"],
      [],
      ["undeclared-line-target", "kind-prop-place"],
      [],
      [],
      ["unknown-write-target", "variant-layouts", "variant-layouts"],
      ["unknown-write-target", "kind-prop-place"],
      ["unresolved-variable", "unknown-write-target", "kind-prop-place", "kind-prop-value"],
      [
        "unresolved-variable",
        "undeclared-line-target",
        "unknown-write-target",
        "kind-prop-place",
        "kind-prop-place",
        "kind-prop-value",
        "declared-name-of-keyword",
      ],
      ["unresolved-variable", "unknown-write-target", "kind-prop-place", "kind-prop-place", "kind-prop-value", "declared-name-of-keyword"],
    ]);
  });
});
