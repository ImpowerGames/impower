import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { UNIQUE_NAME_CODES } from "../../src/compiler/validators";

const URI = "file:///main.sd";

const SCENE = `
scene start
  Hello.
end
`;

const found = (source: string): [number, string, Record<string, unknown>][] => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: source + SCENE, version: 1, languageId: "sparkdown" }] as never,
  });
  const { diagnostics } = compiler.compile({ textDocument: { uri: URI } }).program;
  const byLine = [...(diagnostics?.[URI] ?? [])].sort((a, b) => a.range.start.line - b.range.start.line);
  return byLine.map(({ code, severity, range, data }) => {
    expect(severity, String(code)).toBe(String(code).startsWith("kind") || UNIQUE_NAME_CODES.has(String(code)) ? 1 : 2);
    return [range.start.line + 1, String(code), (data as { values: Record<string, unknown> }).values];
  });
};

const KINDS = ["dialogue", "action", "title", "heading", "transitional"];

describe("an element or a template named after a kind of line (I-3605)", () => {
  test.each(KINDS)("an element named `%s` gets one error with the `content` to write", (kind) => {
    const source = `layout menu {
  frame {
    ${kind} { text }
  }
}
`;
    expect(found(source)).toEqual([[3, "kind-named-element", { kind }]]);
  });

  test("so does one in the layout named after that kind, in a component, in a branch and with classes", () => {
    const source = `store wide = true

replace layout dialogue {
  dialogue { text }
}

component panel {
  title.large { text }
}

layout menu {
  panel
  if wide then
    heading { text }
  end
}
`;
    expect(found(source).filter(([, code]) => code === "kind-named-element")).toEqual([
      [4, "kind-named-element", { kind: "dialogue" }],
      [8, "kind-named-element", { kind: "title" }],
      [14, "kind-named-element", { kind: "heading" }],
    ]);
  });

  test("a template with a kind as a class gets one error, and no warning that it takes no line", () => {
    const source = `layout phone {
  stream {
    template.dialogue { text }
    template.bubble.action { text }
  }
}
`;
    expect(found(source)).toEqual([
      [3, "kind-named-template", { kind: "dialogue" }],
      [4, "kind-named-template", { kind: "action" }],
    ]);
  });

  test("the error marks the element's name or the template's class, also after an edit above it", () => {
    const source = `layout phone {
  frame { dialogue.big { text } }
  stream {
    template.bubble.action { text }
    template.dialogue.title.big #variant=send { text }
    template
      .heading { text }
  }
}
${SCENE}`;
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" }] as never,
    });
    const marked = (text: string) =>
      (compiler.compile({ textDocument: { uri: URI } }).program.diagnostics?.[URI] ?? [])
        .filter(({ code }) => String(code).startsWith("kind"))
        .map(({ range }) => text.split("\n")[range.start.line]!.slice(range.start.character, range.end.character))
        .sort();
    const words = ["action", "dialogue", "dialogue.title", "dialogue.title", "heading"];
    expect(marked(source)).toEqual(words);
    const above = "store wide = true\n\n";
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, text: above }],
    });
    expect(marked(above + source)).toEqual(words);
  });

  test("a template that holds an element named after a kind gets the element's error alone", () => {
    const source = `layout phone {
  stream {
    template.bubble { dialogue { text } }
  }
}
`;
    expect(found(source)).toEqual([[3, "kind-named-element", { kind: "dialogue" }]]);
  });

  test("an entry written straight in a stream gets one report with the template to write", () => {
    const source = `layout phone {
  stream {
    dialogue.bubble { text }
    content.bubble #kind=dialogue { text }
  }
}
`;
    expect(found(source)).toEqual([
      [3, "kind-without-template", { owner: "stream", head: "dialogue.bubble", template: "template.bubble #kind=dialogue" }],
      [4, "component-without-template", { owner: "stream", head: "content.bubble" }],
    ]);
  });

  test("the template to write carries no kind as a class, in a stream and in a cast", () => {
    const source = `layout phone {
  stream {
    bubble.dialogue.big { text }
    dialogue.action { text }
  }
  cast {
    title.actor { text }
  }
}
`;
    const all = found(source);
    expect(all.filter(([, code]) => UNIQUE_NAME_CODES.has(code))).toEqual([
      [3, "class-name-of-builtin", { kind_taken: "layout", name: "dialogue" }],
      [4, "class-name-of-builtin", { kind_taken: "layout", name: "action" }],
    ]);
    const reports = all.filter(([, code]) => !UNIQUE_NAME_CODES.has(code));
    expect(reports).toEqual([
      [3, "element-without-template", { owner: "stream", head: "bubble.dialogue.big", template: "template.bubble.big #kind=dialogue" }],
      [4, "kind-without-template", { owner: "stream", head: "dialogue.action", template: "template #kind=dialogue" }],
      [7, "kind-without-template", { owner: "cast", head: "title.actor", template: "template.actor #kind=title" }],
    ]);
    const written = reports.reduce(
      (text, [, , { head, template }]) => text.replace(String(head), String(template)),
      source,
    );
    expect(found(written)).toEqual([]);
  });

  test("the forms that replace them, a component's use, a class and a style's name get none", () => {
    const source = `component title {
  frame { text "Chapter" }
}

replace layout dialogue {
  content { text }
}

layout menu {
  title
  frame.action { text "Still" }
  content.large #kind=heading { text }
  stream {
    template.bubble #kind=dialogue { text }
  }
}

override style.dialogue {
  color = "red"
}
`;
    expect(found(source).filter(([, code]) => code.startsWith("kind") || code === "template-kind")).toEqual([]);
  });
});
