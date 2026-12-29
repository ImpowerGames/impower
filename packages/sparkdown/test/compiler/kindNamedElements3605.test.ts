import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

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
    expect(severity, String(code)).toBe(String(code).startsWith("kind") ? 1 : 2);
    return [range.start.line + 1, String(code), (data as { values: Record<string, unknown> }).values];
  });
};

const KINDS = ["dialogue", "action", "title", "heading", "transitional"];

describe("an element or a template named after a kind of line (I-3605)", () => {
  test.each(KINDS)("an element named `%s` gets one error with the `content` to write", (kind) => {
    const source = `layout box {
  frame {
    ${kind} { text }
  }
}
`;
    expect(found(source)).toEqual([[3, "kind-named-element", { kind }]]);
  });

  test("so does one in the layout named after that kind, in a component, in a branch and with classes", () => {
    const source = `store wide = true

layout dialogue {
  dialogue { text }
}

component panel {
  title.large { text }
}

layout box {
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

  test("the forms that replace them, a component's use, a class and a style's name get none", () => {
    const source = `component title {
  frame { text "Chapter" }
}

layout dialogue {
  content { text }
}

layout box {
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
