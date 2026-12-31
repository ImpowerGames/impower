import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { compileSource } from "./compileSnapshot";
import { parseSource } from "./grammarSnapshot";
import { coded, reportText } from "../reportText";

const URI = "file:///main.sd";

function treeOf(body: string): any[] {
  const entry = compileSource(`component tile {\n${body}\n}\n`).find((e) => e.block?.sparkle?.components);
  return (entry?.block?.sparkle?.components as any).tile.children;
}

function structKeysOf(body: string): string[] {
  const entry = compileSource(`component tile {\n${body}\n}\n`).find((e) => e.block?.context?.["component"]);
  return Object.keys((entry?.block?.context?.["component"] as any).tile);
}

function reports(body: string): [text: string, message: string][] {
  const text = `component tile {\n${body}\n}\nscene start\nend\n`;
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as any);
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  const lines = text.split("\n");
  const offset = (at: { line: number; character: number }) =>
    lines.slice(0, at.line).reduce((sum, line) => sum + line.length + 1, 0) + at.character;
  return (program.diagnostics?.[URI] ?? []).map((d) => [
    text.slice(offset(d.range.start), offset(d.range.end)),
    reportText(d),
  ]);
}

function tokens(body: string, names: string[]): [name: string, text: string][] {
  const text = `component tile {\n${body}\n}\n`;
  const found: [string, string][] = [];
  parseSource(text).iterate({
    enter: (node) => {
      if (names.includes(node.name)) found.push([node.name, text.slice(node.from, node.to)]);
    },
  });
  return found;
}

const element = (tag: string) => expect.objectContaining({ kind: "element", tag });

const slotTakes = (part: string) => `A \`slot\` takes a name and nothing else, as in \`slot footer\`, so this ${part} is ignored.`;
const fillTakes = (part: string) =>
  `A \`fill\` takes a name and its \`{ … }\` block and nothing else, as in \`fill footer { … }\`, so this ${part} is ignored.`;

describe("the word after `slot` or `fill` is its name (I-3853)", () => {
  test("on lines of their own", () => {
    expect(treeOf("  slot\n  slot footer")).toEqual([{ kind: "slot" }, { kind: "slot", name: "footer" }]);
    expect(treeOf('  fill footer {\n    button "Sort"\n  }')).toEqual([
      { kind: "fill", name: "footer", children: [element("button")] },
    ]);
    expect(treeOf("  fill footer\n  {\n    text\n  }")).toEqual([
      { kind: "fill", name: "footer", children: [element("text")] },
    ]);
    expect(treeOf('  fill {\n    text "x"\n  }')).toEqual([{ kind: "fill", children: [element("text")] }]);
  });

  test("in one-line bodies", () => {
    expect(treeOf("  box { slot caption }")[0].children).toEqual([{ kind: "slot", name: "caption" }]);
    expect(treeOf("  feed { fill message { content #kind=dialogue { text } } }")[0].children).toEqual([
      { kind: "fill", name: "message", children: [element("content")] },
    ]);
    expect(treeOf('  box { slot; text "after" }')[0].children).toEqual([{ kind: "slot" }, element("text")]);
    expect(treeOf("  box { slot text }")[0].children).toEqual([{ kind: "slot", name: "text" }]);
    expect(treeOf("  box { slot text; text }")[0].children).toEqual([{ kind: "slot", name: "text" }, element("text")]);
  });

  test("a second word on the line is the next element", () => {
    expect(treeOf("  box { slot footer text }")[0].children).toEqual([{ kind: "slot", name: "footer" }, element("text")]);
    expect(treeOf("  box { slot a slot b }")[0].children).toEqual([
      { kind: "slot", name: "a" },
      { kind: "slot", name: "b" },
    ]);
  });

  test("a word that opens or closes a control block is not a name", () => {
    expect(treeOf("  if on then slot else slot b end")).toEqual([
      expect.objectContaining({
        branches: [expect.objectContaining({ children: [{ kind: "slot" }] })],
        else: [{ kind: "slot", name: "b" }],
      }),
    ]);
    expect(treeOf("  if on then slot elseif off then slot end")[0].branches).toHaveLength(2);
    expect(treeOf("  slot if on then text end")).toEqual([{ kind: "slot" }, expect.objectContaining({ kind: "if" })]);
    expect(treeOf("  slot for i = 1, 2 do text end")).toEqual([{ kind: "slot" }, expect.objectContaining({ kind: "for" })]);
    expect(treeOf("  match on do case 1; slot case 2; slot b end")[0].cases.map((c: any) => c.children)).toEqual([
      [{ kind: "slot" }],
      [{ kind: "slot", name: "b" }],
    ]);
    expect(treeOf("  slot ending")).toEqual([{ kind: "slot", name: "ending" }]);
  });

  test("a comment is no part of the name", () => {
    expect(treeOf("  slot -- footer\n  slot side -- the side")).toEqual([{ kind: "slot" }, { kind: "slot", name: "side" }]);
    expect(treeOf("  slot --[[ the ]] footer")).toEqual([{ kind: "slot", name: "footer" }]);
    expect(reports("  slot --[[ the ]] footer --[[ x ]]\n  slot -- the default slot")).toEqual([]);
  });

  test("a comment between the word and its name leaves them two words, with or without spaces", () => {
    for (const gap of [" --[[ the ]] ", "--[[ the ]]", " --[[ the ]]", "--[[ the ]] ", "--[[ a ]]--[[ b ]]"]) {
      const body = `  slot${gap}footer\n  fill${gap}side { text }`;
      expect(treeOf(body)).toEqual([
        { kind: "slot", name: "footer" },
        { kind: "fill", name: "side", children: [element("text")] },
      ]);
      expect(structKeysOf(body)).toEqual(expect.arrayContaining(["slot footer", "fill side"]));
      expect(reports(body)).toEqual([]);
    }
  });

  test("a longer element name that begins with either word stays an element", () => {
    expect(treeOf("  slots\n  fill_bar\n  slot2")).toEqual([element("slots"), element("fill_bar"), element("slot2")]);
    expect(reports("  slot-side {}").map(([text]) => text)).toEqual(["slot-side"]);
  });

  test("the name is a token of its own, and no class", () => {
    const names = ["LuauSparkleEntryElementName", "LuauSparkleSlotName", "LuauSparkleClassName", "LuauSparkleElementName"];
    expect(tokens("  slot\n  slot footer\n  fill side { aisle.wide }", names)).toEqual([
      ["LuauSparkleEntryElementName", "slot"],
      ["LuauSparkleEntryElementName", "slot"],
      ["LuauSparkleSlotName", "footer"],
      ["LuauSparkleEntryElementName", "fill"],
      ["LuauSparkleSlotName", "side"],
      ["LuauSparkleElementName", "aisle"],
      ["LuauSparkleClassName", "wide"],
    ]);
  });
});

describe("anything but a name on a `slot` or `fill` line is reported (I-3853)", () => {
  test("names, blocks and comments give nothing", () => {
    expect(reports('  slot\n  slot footer\n  box { fill; fill side { text "x" } }\n  fill { text "x" }')).toEqual([]);
  });

  const PARTS: [written: string, part: string][] = [
    [".wide", "class"],
    ["#child_gap=4", "prop"],
    ["#child_gap=calc(4px)", "prop"],
    ["#child_gap={\n    4\n  }", "prop"],
    ["@click=go", "event"],
    ["@click=go()", "event"],
    ["@click={\n    go()\n  }", "event"],
    ['"some text"', "text"],
    ["'some text'", "text"],
    ['("x", 2)', "list of values"],
  ];

  for (const [written, part] of PARTS) {
    test(`${JSON.stringify(written)} is reported as a ${part}`, () => {
      for (const [head, message] of [["slot", slotTakes(part)], ["slot footer", slotTakes(part)], ["fill", fillTakes(part)], ["fill footer", fillTakes(part)]] as const) {
        const block = head.startsWith("fill") ? " { text }" : "";
        const found = reports(`  ${head} ${written}${block}`);
        expect(found.filter(([, m]) => m === message)).toEqual([[written, message]]);
        expect(found.filter(([, m]) => m === coded("invalid-syntax"))).toEqual([]);
        expect(treeOf(`  ${head} ${written}${block}`)[0].name).toBe(head.split(" ")[1]);
      }
    });
  }

  test("each part on the head is reported on its own", () => {
    expect(reports('  slot footer.wide #child_gap=4 "ignored text"')).toEqual([
      [".wide", slotTakes("class")],
      ["#child_gap=4", slotTakes("prop")],
      ['"ignored text"', slotTakes("text")],
    ]);
  });

  test("a dot names no slot", () => {
    expect(treeOf("  slot.footer\n  fill.footer { text }")).toEqual([
      { kind: "slot" },
      { kind: "fill", children: [element("text")] },
    ]);
    expect(reports("  slot.footer\n  fill.footer { text }")).toEqual([
      [".footer", slotTakes("class")],
      [".footer", fillTakes("class")],
    ]);
  });

  test("a line that goes on from a `slot` is part of it, and names no slot", () => {
    expect(treeOf("  slot\n    .footer")).toEqual([{ kind: "slot" }]);
    expect(treeOf("  slot\n  footer")).toEqual([{ kind: "slot" }, element("footer")]);
    expect(reports("  slot\n    .footer")).toEqual([[".footer", slotTakes("class")]]);
    expect(reports('  slot footer\n    .wide\n    "text"')).toEqual([
      [".wide", slotTakes("class")],
      ['"text"', slotTakes("text")],
    ]);
  });

  test("a list on a component's `slot` is reported", () => {
    const noList = "A `slot` in a component takes no list: it is filled where the component is used";
    expect(reports("  slot { text }\n  slot footer { text }")).toEqual([
      ["{ text }", noList],
      ["{ text }", noList],
    ]);
  });

  test("a hyphen in the name is reported as in any name", () => {
    expect(reports("  slot my-footer").map(([text]) => text)).toEqual(["my-footer"]);
    expect(treeOf("  slot my-footer")).toHaveLength(1);
  });
});
