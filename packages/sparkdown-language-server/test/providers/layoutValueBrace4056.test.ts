import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { beforeAll, describe, expect, test } from "vitest";
import { getDefinition } from "../../src/utils/providers/getDefinition";
import { getHover } from "../../src/utils/providers/getHover";
import { formatSource } from "../formatter/formatSource";
import { completeAt } from "./braceCompletionHarness";

const URI = "file:///proj/main.sd";

const script = (line: string) =>
  `store gap = 3

define image.hero {
  src = "x"
}

override style.card {
  __accent = "red"
}

layout hud {
  ${line}
}
`;

const programOf = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler.compile({ textDocument: { uri: URI } }).program;
};

const open = (marked: string) => {
  const source = script(marked);
  const text = source.replace("|", "");
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  const document = documents.get(URI)!;
  return { documents, document, position: document.positionAt(source.indexOf("|")), program: programOf(text) };
};

const hoverAt = async (marked: string) => {
  const { documents, document, position, program } = open(marked);
  const hover = await getHover(document, documents.tree(URI), documents.annotations(URI), program, undefined, position);
  return hover && { text: (hover.contents as { value: string }).value, marked: document.getText(hover.range) };
};

const labels = (marked: string) => {
  const source = script(marked);
  return completeAt(source, programOf(source.replace("|", ""))).map((item) => String(item.label));
};

const definitionAt = (marked: string) => {
  const { documents, document, position, program } = open(marked);
  const workspace = {
    document: (uri: string) => documents.get(uri),
    tree: (uri: string) => documents.tree(uri),
    annotations: (uri: string) => documents.annotations(uri),
    program: () => program,
    uris: () => [URI],
  };
  return getDefinition(document, documents.tree(URI), program, workspace as never, position)?.map((d) => d.range.start);
};

beforeAll(() => {
  programOf(script("text"));
}, 60_000);

describe("editor help in and after a `{…}` value on one line (I-4056)", () => {
  test("a custom property's name with a `{…}` value has its hover", async () => {
    expect((await hoverAt("row #__ac|cent={gap}"))?.marked).toBe("__accent");
  });

  test("a custom property read in a `{…}` value has its hover, and one in the text after it has none", async () => {
    expect((await hoverAt('row #width={"var(__ac|cent)"}'))?.marked).toBe("__accent");
    expect(await hoverAt('row #gap={gap} "var(__ac|cent)"')).toBeNull();
  });

  test("a stream setting's hover covers the setting and not the parts after it", async () => {
    expect((await hoverAt("stream #adv|ance={gap} #pause=2 { template { text } }"))?.marked).toBe("#advance={gap}");
  });

  test.each(["add", "from", "advance", "clear"])("the hover of `#%s={…}` is not shown on the parts after it", async (prop) => {
    const line = `stream { template #${prop}={gap} .wide { text } }`;
    expect((await hoverAt(line.replace(`#${prop}`, `#${prop[0]}|${prop.slice(1)}`)))?.marked).toContain(`#${prop}`);
    expect(await hoverAt(line.replace(".wide", ".wi|de"))).toBeNull();
  });

  test("a `#variant` after a `{…}` value has its hover", async () => {
    expect((await hoverAt("text #gap={gap} #var|iant=cg"))?.marked).toBe("#variant=cg");
  });

  test.each(["row #gap={|}", "row #gap={ | }", "row #gap={ga|}", "row #gap={gap + |}"])("`%s` offers the names in scope", (line) => {
    expect(labels(line)).toContain("gap");
  });

  test.each(["image #image=|", "image #gap={gap} #image=|", "image #gap={gap} #image=he|"])("`%s` offers the pictures", (line) => {
    expect(labels(line)).toContain("hero");
  });

  test("a custom property is offered in a quoted value after a `{…}` value, and not in its code", () => {
    expect(labels('row #gap={gap} #width="var(__acc|)"')).toContain("__accent");
    expect(labels("row #gap={var(__acc|)}")).not.toContain("__accent");
  });

  test("go to definition finds a variable in a `{…}` value", () => {
    expect(definitionAt("row #gap={g|ap} .wide")).toEqual([{ line: 0, character: 6 }]);
  });
});

describe("Format Document spaces a block's `{` from the value before it (I-4056)", () => {
  test.each([
    ["row #child_gap=8{ text }", "row #child_gap=8 { text }"],
    ["row #child_gap=8{text}", "row #child_gap=8 { text }"],
    ["row #child_gap={gap}{ text }", "row #child_gap={gap} { text }"],
    ["button @click=go{ text }", "button @click=go { text }"],
    ["row #child_gap=8{ slot{ hud } }", "row #child_gap=8 { slot { hud } }"],
    ["row #child_gap=8{\n    text\n  }", "row #child_gap=8 {\n    text\n  }"],
    ['button @click=go(1){ text "x" }', 'button @click=go(1) { text "x" }'],
    ["button @click=go({ id = 3 }, f(2)){text}", "button @click=go({ id = 3 }, f(2)) { text }"],
    ["row #color=rgb(1,2,3){ text }", "row #color=rgb(1,2,3) { text }"],
    ["row #width=(100){ card(gap) }", "row #width=(100) { card(gap) }"],
    ["row #width=(100){\n    text\n  }", "row #width=(100) {\n    text\n  }"],
  ])("`%s` becomes `%s`", (written, expected) => {
    const formatted = formatSource(script(written));
    expect(formatted).toBe(script(expected));
    expect(formatSource(formatted)).toBe(formatted);
  });
});
