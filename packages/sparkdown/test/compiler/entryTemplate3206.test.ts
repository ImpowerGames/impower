import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import type { StreamNode } from "../../src/compiler/types/sparkleTypes";
import { chooseCastTemplate, chooseTemplate, findTemplate, templateKinds, templateSignature } from "../../src/compiler/syntax/layoutStreams";
import { holdsLine } from "../../src/compiler/syntax/variantLayouts";
import { compileSource } from "./compileSnapshot";
import entryTemplates from "../../src/compiler/syntax/entryTemplates.diagnostics";
import { coded, reportText } from "../reportText";

const HERE = dirname(fileURLToPath(import.meta.url));
const GUIDE = resolve(HERE, "../../docs/guide");

function layoutAst(source: string): any {
  const entries = compileSource(source);
  return entries.find((e) => e.block?.sparkle?.layouts)?.block?.sparkle?.layouts;
}

function compile(source: string) {
  const uri = "file:///main.sd";
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
    ] as never,
  });
  const program = compiler.compile({ textDocument: { uri } }).program;
  return { program, uri };
}

function warnings(source: string): string[] {
  const { program, uri } = compile(source);
  return (program.diagnostics?.[uri] ?? []).map((d) => {
    const message = reportText(d);
    return `${d.range.start.line + 1}: ${message}`;
  });
}

const CHARACTERS = `define character.mia {
  name = "MIA"
}
`;

const NOT_TEMPLATE = (tag: string, head: string) =>
  coded("element-without-template", { owner: tag, head, template: `template.${head}` });

const OUTSIDE =
  "A `template` makes entries only when it is written directly inside a `stream` or a `cast`, so this one is ignored.";

const NO_KIND =
  coded("template-kind");

describe("a stream or a cast keeps only its template elements (#3206)", () => {
  test("the stream's templates are its template children, and a non-template child is dropped with a warning naming the template form", () => {
    const source = `layout phone {
  stream {
    template.bubble { framed { content #kind=dialogue { text } } }
    content.bubble #kind=dialogue { text }
  }
}
`;
    const stream = layoutAst(source).phone.children[0];
    expect(stream.templates.map((t: any) => [t.tag, t.classes])).toEqual([["template", ["bubble"]]]);
    expect(warnings(source)).toContain(`4: ${coded("component-without-template", { owner: "stream", head: "content.bubble" })}`);
  });

  test("a cast's non-template child gets the warning with the template form", () => {
    const source = `layout main {
  cast {
    actor { portrait { image } }
  }
}
`;
    expect(layoutAst(source).main.children[0].templates).toEqual([]);
    expect(warnings(source)).toContain(`3: ${NOT_TEMPLATE("cast", "actor")}`);
  });

  test("a component named template, stream or cast is ignored with a warning", () => {
    const source = `component template {
  banner
}

component cast {
  banner
}

component stream {
  banner
}

layout phone {
  stream {
    template #kind=dialogue { text }
  }
}
`;
    const { program } = compile(source);
    expect(Object.values(program.sparkle?.components ?? {}).filter((component) => !component.builtin)).toEqual([]);
    expect(warnings(source).filter((w) => w.includes("this component is ignored"))).toEqual([
      "1: `template` is a built-in element of streams and casts, so a component cannot be named `template`; this component is ignored.",
      "5: `cast` is a built-in element of streams and casts, so a component cannot be named `cast`; this component is ignored.",
      "9: `stream` is a built-in element of streams and casts, so a component cannot be named `stream`; this component is ignored.",
    ]);
  });

  test("a template outside a stream or a cast is dropped with a warning", () => {
    const source = `layout card {
  template #kind=dialogue { text }
  frame {
    template #kind=action { text }
  }
}
`;
    const card = layoutAst(source).card;
    expect(card.children.map((c: any) => c.tag)).toEqual(["frame"]);
    expect(card.children[0].children).toEqual([]);
    expect(warnings(source).filter((w) => w.endsWith(OUTSIDE))).toEqual([`2: ${OUTSIDE}`, `4: ${OUTSIDE}`]);
  });
});

describe("a template built from a component takes only the kinds the component places (#3206)", () => {
  const source = `component badge {
  box { slot caption }
}

component framed {
  box { slot }
}

layout phone {
  stream {
    template.incoming #variant=receive { badge { content #kind=dialogue { text } } }
    template.framed { framed { content #kind=dialogue { text } } }
  }
}
`;

  test("content given to a component with no slot for it does not make the template take its kind", () => {
    const { program } = compile(source);
    const stream = program.sparkle!.layouts!["phone"]!.children[0] as StreamNode;
    const components = program.sparkle!.components!;
    expect(chooseTemplate(stream, ["dialogue"], { variant: "receive" }, { components })).toBe(1);
    expect(templateKinds(stream.templates[0]!, components).has("dialogue")).toBe(false);
    expect(templateKinds(stream.templates[1]!, components).has("dialogue")).toBe(true);
  });

  test("that template is reported as taking no line, and the one whose slot places the kind is not", () => {
    expect(warnings(source).filter((w) => w.endsWith(NO_KIND))).toEqual([`11: ${NO_KIND}`]);
  });

  test("a component nested in itself inside a template still places the kind its caller gives it", () => {
    const nested = `component framed {
  box { slot }
}

layout phone {
  stream {
    template.bubble { framed { framed { content #kind=dialogue { text } } } }
  }
}
`;
    const { program } = compile(nested);
    const stream = program.sparkle!.layouts!["phone"]!.children[0] as StreamNode;
    expect(templateKinds(stream.templates[0]!, program.sparkle!.components!).has("dialogue")).toBe(true);
    expect(warnings(nested).filter((w) => w.endsWith(NO_KIND))).toEqual([]);
  });

  test("a template declared in a component takes the kind its caller fills into the component's slot", () => {
    const filled = `component thread {
  stream {
    template.bubble { slot message }
  }
}

layout phone {
  thread {
    fill message { content #kind=dialogue { text } }
  }
}
`;
    const { program } = compile(filled);
    expect(warnings(filled).filter((w) => w.endsWith(NO_KIND))).toEqual([]);
    expect(holdsLine(program.sparkle, "phone", "dialogue", {})).toBe(true);
  });

  test("a template whose caller slot every call leaves unfilled is reported as taking no line", () => {
    const unfilled = `component feed {
  stream {
    template { slot message }
  }
}

layout excerpt {
  feed
}
`;
    expect(warnings(unfilled).filter((w) => w.endsWith(NO_KIND))).toEqual([`3: ${NO_KIND}`]);
    expect(warnings(unfilled.replace("  feed\n}", "  feed { fill message { content #kind=dialogue { text } } }\n}")).filter((w) => w.endsWith(NO_KIND))).toEqual([]);
  });

  test("a component call written directly inside a stream is told to go inside a template", () => {
    expect(
      warnings(`component framed {
  box { slot }
}

layout phone {
  stream {
    framed { content #kind=dialogue { text } }
  }
}
`).filter((w) => / (?:element|component)-without-template /.test(w)),
    ).toEqual([
      `7: ${coded("component-without-template", { owner: "stream", head: "framed" })}`,
    ]);
  });
});

describe("the template warnings after an edit above the layout (#3206)", () => {
  const URI = "inmemory:///main.sd";
  const SOURCE = `scene main
  Hello.
end

component framed {
  box { slot }
}

layout phone {
  stream {
    framed { content #kind=dialogue { text } }
    content.bubble #kind=dialogue { text }
    template.bubble { text }
    template #kind=dialogue { dots #variant=left { text } }
  }
}
`;
  const file = (text: string, version: number) => ({
    uri: URI,
    type: "script",
    name: "main",
    ext: "sd",
    text,
    version,
    languageId: "sparkdown",
  });
  const marked = (compiler: SparkdownCompiler, text: string): string[] => {
    const program = compiler.compile({ textDocument: { uri: URI } }).program;
    const lines = text.split("\n");
    return ((program.diagnostics as any)?.[URI] ?? [])
      .filter((d: any) => Object.hasOwn(entryTemplates, String(d.code)))
      .map((d: any) => `${d.range.start.line}:${lines[d.range.start.line]!.slice(d.range.start.character, d.range.end.character)}`)
      .sort();
  };

  test("mark the same words a fresh compile marks", () => {
    const compiler = new SparkdownCompiler();
    compiler.configure({ files: [file(SOURCE, 1)] } as never);
    expect(marked(compiler, SOURCE)).toEqual(["10:framed", "11:content", "12:template", "13:#variant=left"]);
    const inserted = "  Hello again.\n  And again.\n";
    const edited = SOURCE.replace("  Hello.\n", `  Hello.\n${inserted}`);
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [{ range: { start: { line: 2, character: 0 }, end: { line: 2, character: 0 } }, text: inserted }],
    } as never);
    const fresh = new SparkdownCompiler();
    fresh.configure({ files: [file(edited, 1)] } as never);
    expect(marked(compiler, edited)).toEqual(marked(fresh, edited));
    expect(marked(compiler, edited)).toEqual(["12:framed", "13:content", "14:template", "15:#variant=left"]);
  });
});

describe("a stream template that can take no line is reported (#3206)", () => {
  test("a template with no kind class and no kind element warns, and one naming a kind either way is quiet", () => {
    const source = `layout phone {
  stream {
    template.bubble { text }
    template.bubble #kind=dialogue { text }
    template.wrapped { framed { content #kind=action { text } } }
  }
}
`;
    expect(warnings(source).filter((w) => w.endsWith(NO_KIND))).toEqual([`3: ${NO_KIND}`]);
  });

  test("a kind written to with @name: anywhere in the program counts as a kind", () => {
    const source = `layout notes {
  stream {
    template.note { text }
  }
}

scene start
  [[open notes]]
  @note: Remember the key.
end
`;
    expect(warnings(source).filter((w) => w.endsWith(NO_KIND))).toEqual([]);
  });
});

describe("template-only properties are checked in layouts (#3206)", () => {
  const propWarnings = (source: string) =>
    warnings(source).filter((w) => /: (?:prop-outside-stream-template|variant-on-cast-template|stream-prop-on-cast-template|limit-inside-template)\b/.test(w));

  test("#add and #from apply only on a stream template", () => {
    expect(
      propWarnings(`layout phone {
  strip #add=after { text }
  stream {
    template #kind=dialogue #add=after #from=strip { text }
  }
  cast {
    template.actor #from=strip { portrait { image } }
  }
}
`),
    ).toEqual([
      `2: ${coded("prop-outside-stream-template", { prop: "add" })}`,
      `7: ${coded("stream-prop-on-cast-template", { prop: "from" })}`,
    ]);
  });

  test("#variant on a cast template warns, and #speaker on one is quiet", () => {
    expect(
      propWarnings(`${CHARACTERS}
layout main {
  cast {
    template.actor #variant=left { portrait { image } }
    template.actor.tall #speaker=mia { portrait { image } }
  }
}
`),
    ).toEqual([
      `7: ${coded("variant-on-cast-template")}`,
    ]);
  });

  test("#variant and #speaker on an element inside a template warn, and on a plain layout element or in a style they are quiet", () => {
    expect(
      propWarnings(`${CHARACTERS}
replace layout exchange {
  speakername #variant=left { text }
  speakername #speaker=mia { text }
  stream {
    template.bubble #variant=left #speaker=mia {
      content #kind=dialogue #variant=right { text }
      speakername #speaker=mia { text }
    }
  }
}

define style.bubble {
  (#variant=left) { opacity = 1 }
  (#speaker=mia) { opacity = 1 }
}
`),
    ).toEqual([
      `10: ${coded("limit-inside-template", { prop: "variant" })}`,
      `11: ${coded("limit-inside-template", { prop: "speaker" })}`,
    ]);
  });
});

describe("which template a line uses (#3206)", () => {
  const stream = (templates: string): StreamNode => {
    const source = `layout phone {
  stream {
${templates}
  }
}
`;
    return layoutAst(source).phone.children[0];
  };

  test("a template takes every kind it carries as a class or names with an element inside it, stopping at a nested stream", () => {
    const node = stream(`    template.note #kind=action { content #kind=dialogue { text } }
    template.other { inner { stream { template #kind=heading { text } } } }`);
    expect(chooseTemplate(node, ["action"], {})).toBe(0);
    expect(chooseTemplate(node, ["dialogue"], {})).toBe(0);
    expect(chooseTemplate(node, ["heading"], {})).toBe(-1);
  });

  test("the order of preference is both labels, then #variant, then #speaker, then neither, and the first written wins a tie", () => {
    const node = stream(`    template.plain #kind=dialogue { text }
    template.mia #kind=dialogue #speaker=mia { text }
    template.left #kind=dialogue #variant=left { text }
    template.both #kind=dialogue #variant=left #speaker=mia { text }
    template.left_again #kind=dialogue #variant=left { text }`);
    expect(chooseTemplate(node, ["dialogue"], { variant: "left", speaker: "mia" })).toBe(3);
    expect(chooseTemplate(node, ["dialogue"], { variant: "left", speaker: "sam" })).toBe(2);
    expect(chooseTemplate(node, ["dialogue"], { speaker: "mia" })).toBe(1);
    expect(chooseTemplate(node, ["dialogue"], { variant: "right", speaker: "sam" })).toBe(0);
  });

  test("a template's signature ignores where it is written and tells different templates apart", () => {
    const castOf = (body: string) => layoutAst(`layout main {\n  cast {\n${body}\n  }\n}\n`).main.children[0] as StreamNode;
    const BOUND = "    template.special #speaker={selected} { portrait { image } }";
    const FALLBACK = "    template.fallback { backdrop { image } }";
    const first = castOf(`${FALLBACK}\n${BOUND}`);
    const moved = castOf(`${BOUND}\n\n\n${FALLBACK}`);
    expect(templateSignature(moved.templates[0]!)).toBe(templateSignature(first.templates[1]!));
    expect(templateSignature(moved.templates[1]!)).toBe(templateSignature(first.templates[0]!));
    expect(templateSignature(first.templates[0]!)).not.toBe(templateSignature(first.templates[1]!));
    expect(findTemplate(moved.templates, 1, templateSignature(first.templates[1]!))).toBe(moved.templates[0]);
  });

  test("a cast takes the character's own template, else the first without #speaker", () => {
    const source = `layout main {
  cast {
    template.actor.mia #speaker=mia { portrait { image } }
    template.actor { portrait { image } }
    template.actor.spare { portrait { image } }
  }
}
`;
    const cast = layoutAst(source).main.children[0];
    expect(chooseCastTemplate(cast, "mia")).toBe(0);
    expect(chooseCastTemplate(cast, "sam")).toBe(1);
  });
});

describe("stream, cast and template are highlighted as built-in elements (#3206)", () => {
  test("the parsed tree marks them as built-in element names, as it does text and image", () => {
    const uri = "file:///main.sd";
    const text = "layout main {\n  stream {\n    template #kind=dialogue { text }\n  }\n  cast {\n    template.actor { image }\n  }\n}\n";
    const documents = new SparkdownDocumentRegistry(["references"]);
    documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
    const names: string[] = [];
    documents.tree(uri)!.iterate({
      enter: (node) => {
        if (node.name === "LuauSparkleEntryElementName") names.push(text.slice(node.from, node.to));
      },
    });
    expect(names).toEqual(["stream", "template", "cast", "template"]);
  });

  test("a property written `template = …` in a block is not an element and is not highlighted as one", () => {
    const uri = "file:///main.sd";
    const text = 'layout main {\n  frame {\n    template = "stray"\n  }\n}\n';
    const documents = new SparkdownDocumentRegistry(["references"]);
    documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
    const named: string[] = [];
    documents.tree(uri)!.iterate({
      enter: (node) => {
        if (node.name === "LuauSparkleEntryElementName" || node.name === "BuiltinComponentName") named.push(node.name);
      },
    });
    expect(named).toEqual([]);
    expect(layoutAst(text).main.children[0].children).toEqual([]);
  });

  test.each(["packages/sparkdown/language", "vscode-sparkdown/language"])(
    "the grammar generated into %s names them as built-in elements",
    (dir) => {
      const grammar = JSON.parse(readFileSync(resolve(HERE, "../../../..", dir, "sparkdown.language-grammar.json"), "utf8"));
      const names = (rule: string): string[] =>
        /\(\?:([a-z0-9_]+(?:\|[a-z0-9_]+)+)\)/.exec(grammar.repository[rule].match)![1]!.split("|");
      const builtins = names("BuiltinComponentName");
      expect(builtins).toContain("button");
      expect(names("LuauSparkleEntryElementName")).toEqual(expect.arrayContaining(["stream", "cast", "template"]));
      expect(builtins.filter((name) => ["stream", "cast", "template"].includes(name))).toEqual([]);
    },
  );
});

describe("the guide's stream and cast examples use template and compile clean (#3206)", () => {
  const blocks = (file: string) =>
    [...readFileSync(resolve(GUIDE, file), "utf8").matchAll(/^```sparkdown\n([\s\S]*?)^```$/gm)].map((m) => m[1]!);

  test.each(["Streams.md", "TextBoxes.md", "Variants.md", "Layouts.md", "JoiningLines.md"])(
    "%s has no stream or cast child that is not a template, and no template warning",
    (file) => {
      for (const block of blocks(file).filter((b) => /\b(stream|cast)[.#\w=-]* *\{/.test(b))) {
        const found = warnings(`${CHARACTERS}${block}`).filter(
          (w) => Object.keys(entryTemplates).some((code) => w.includes(`: ${code}`)),
        );
        expect(found, block).toEqual([]);
      }
    },
  );
});
