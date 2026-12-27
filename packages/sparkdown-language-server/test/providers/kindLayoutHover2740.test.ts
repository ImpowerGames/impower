import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";

let version = 0;

const hoverAt = async (text: string, needle: string, from = 0) => {
  const uri = `file:///kinds${++version}.sd`;
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri, text, version, languageId: "sparkdown" } });
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri, type: "script", name: "main", ext: "sd", text, version, languageId: "sparkdown" }] as never,
  });
  const program = compiler.compile({ textDocument: { uri } }).program;
  const document = documents.get(uri)!;
  const hover = await getHover(
    document,
    documents.tree(uri),
    documents.annotations(uri),
    program,
    undefined,
    document.positionAt(text.indexOf(needle, from) + 1),
  );
  if (!hover) {
    return null;
  }
  return {
    value: (hover.contents as { value: string }).value,
    marked: document.getText(hover.range),
  };
};

describe("hover on a layout named after a kind of text (I-2740)", () => {
  it("says a built-in kind's layout opens by itself and what closes it", async () => {
    const text = "replace layout textbox {\n  slot { action }\n}\n\nlayout dialogue {\n  dialogue { text }\n}\n";
    const hover = await hoverAt(text, "dialogue {");
    expect(hover?.marked).toBe("dialogue");
    expect(hover?.value).toContain("opens by itself");
    expect(hover?.value).toContain("A dialogue line goes to every open layout that holds an element named `dialogue` or lists `dialogue` in its `slot`, and the `slot` turns to `dialogue`. When no open layout does, the line opens `dialogue`.");
    expect(hover?.value).toContain("It then closes when the next line goes to a different layout, or at a beat that shows no text. `[[open dialogue]]` keeps it open until `[[close dialogue]]`, and the next line opens it again after that.");
  });

  it("says a kind's layout listed in the text box opens the text box, and that the story can hold it (I-3866)", async () => {
    const text = "layout dialogue {\n  dialogue { text }\n}\n";
    const hover = await hoverAt(text, "dialogue {");
    expect(hover?.marked).toBe("dialogue");
    expect(hover?.value).toContain("When no open layout does, the line opens `textbox` with `dialogue` in it.");
    expect(hover?.value).toContain("`textbox` then closes when the next line goes to a different layout, or at a beat that shows no text.");
    expect(hover?.value).toContain("`[[open textbox]]` keeps it open until `[[close textbox]]`, and the next line opens it again after that.");
  });

  it.each([
    ["dialogue", "replace layout dialogue {\n  dialogue { text }\n}\n", "A dialogue line goes to every open layout"],
    ["textbox/note", "layout note {\n  note { text }\n}\n\nreplace layout note {\n  note #clear { text }\n}\n", "A line written with `@note:` goes to every open layout"],
    ["choices", "replace layout choices {\n  choice.0 { text }\n}\n", "opens by itself when a menu comes up"],
    ["exchange", 'replace layout exchange {\n  dialogue #variant="left" { text }\n}\n', "opens by itself for a `left` line written to `dialogue`"],
  ])("says how `%s` opens after what the `replace` does (I-3866)", async (path, text, opens) => {
    const name = path.split("/").at(-1)!;
    const hover = await hoverAt(text, name, text.indexOf("replace"));
    expect(hover?.marked).toBe(name);
    expect(hover?.value).toContain(`Puts this layout in the place of \`layout ${name}\``);
    expect(hover?.value).toContain(opens);
  });

  it("says only what the `replace` does on its keyword and on a layout that never opens by itself (I-3866)", async () => {
    const own = "layout hud {\n  meter { text \"HP\" }\n}\n\nreplace layout hud {\n  meter { text \"MP\" }\n}\n";
    for (const [text, needle] of [["replace layout dialogue {\n  dialogue { text }\n}\n", "replace"], [own, "hud {\n  meter { text \"MP\""]] as const) {
      const hover = await hoverAt(text, needle);
      expect(hover?.value).toContain("Puts this layout in the place of");
      expect(hover?.value).not.toContain("opens by itself");
    }
  });

  it("says a layout limited to labelled lines opens by itself for them, on its name and in a list (I-3866)", async () => {
    const box = "replace layout textbox {\n  slot { dialogue | exchange | phone }\n}\n\n";
    const phone = 'layout phone {\n  dialogue #variant="receive" { text }\n  dialogue #variant="send" { text }\n}\n';
    const text = box + phone;
    const listed = await hoverAt(text, "exchange");
    expect(listed?.marked).toBe("exchange");
    expect(listed?.value).toContain(
      "`exchange` opens by itself for a `left` or `right` line written to `dialogue`, as `BUNNY [left]:` writes a `left` line to `dialogue`.",
    );
    expect(listed?.value).toContain("When no open layout does, the line opens `textbox` with `exchange` in it.");
    expect(listed?.value).toContain("`[[open textbox to exchange]]` shows `exchange` here.");
    for (const from of [0, text.indexOf("layout phone")]) {
      const hover = await hoverAt(text, "phone", from);
      expect(hover?.marked).toBe("phone");
      expect(hover?.value).toContain("`phone` opens by itself for a `receive` or `send` line written to `dialogue`");
      expect(hover?.value).toContain("`textbox` then closes when the next line goes to a different layout");
    }
  });

  it("names the @name: line for an author's own kind", async () => {
    const text = "layout note {\n  paper {\n    note { text }\n  }\n}\n";
    const hover = await hoverAt(text, "note {");
    expect(hover?.marked).toBe("note");
    expect(hover?.value).toContain("A line written with `@note:` goes to every open layout that holds an element named `note`");
  });

  it("finds the element of the kind's name inside a component the layout calls", async () => {
    const text =
      "component paper_note {\n  paper {\n    note { text }\n  }\n}\n\nlayout note {\n  paper_note\n}\n\nscene start\n  @note: Buy milk\nend\n";
    const hover = await hoverAt(text, "note {", text.indexOf("layout note"));
    expect(hover?.marked).toBe("note");
    expect(hover?.value).toContain("A line written with `@note:` goes to every open layout that holds an element named `note`");
  });

  it("finds the element of the kind's name in the body of the layout's screen", async () => {
    const text =
      "screen paper {\n  note { text }\n  slot\n}\n\nlayout note in paper {\n}\n\nscene start\n  @note: Buy milk\nend\n";
    const hover = await hoverAt(text, "note in", text.indexOf("layout note"));
    expect(hover?.marked).toBe("note");
    expect(hover?.value).toContain("opens by itself");
  });

  it("says choices opens with a menu and closes on a pick (I-2742)", async () => {
    const text = "layout choices {\n  choices {\n    choice.0 { text }\n  }\n}\n";
    const hover = await hoverAt(text, "choices {");
    expect(hover?.marked).toBe("choices");
    expect(hover?.value).toContain("opens by itself when a menu comes up");
    expect(hover?.value).toContain("It closes when an option is picked.");
    expect(hover?.value).not.toContain("next line goes");
  });

  it.each([
    ["textbox", "replace layout textbox {\n  textbox {\n    slot { dialogue | action }\n  }\n}\n"],
    ["textstream", "replace layout textstream {\n  textstream.paper.ink {\n    textstreamcolumn\n  }\n}\n"],
    ["letter", "layout letter {\n  letter {\n    slot { dialogue | action }\n  }\n}\n"],
    ["hud", "layout hud {\n  hud {\n    meter { text \"HP\" }\n  }\n}\n"],
  ])("says nothing of a kind on `%s`, whose element of that name takes no text (I-3866)", async (name, text) => {
    const hover = await hoverAt(text, name);
    expect(hover?.value ?? "").not.toContain("opens by itself");
    expect(hover?.value ?? "").not.toContain("named after a kind");
  });

  it.each(["main", "textstream"])("says nothing of a kind on `%s`, which no line opens, though its element of that name takes text (I-3866)", async (name) => {
    const hover = await hoverAt(`replace layout ${name} {\n  ${name}\n}\n`, name);
    expect(hover?.value ?? "").not.toContain("opens by itself");
    expect(hover?.value ?? "").not.toContain(`@${name}:`);
  });

  it.each([
    ["in an `if`", "layout note {\n  note {\n    if true then\n      text\n    end\n  }\n}\n"],
    ["from a component", "component words {\n  text\n}\n\nlayout note {\n  note { words }\n}\n"],
    ["with no body", "layout note {\n  note\n}\n"],
  ])("finds the text of the kind's element %s (I-3866)", async (_, text) => {
    const hover = await hoverAt(text, "note", text.indexOf("layout note"));
    expect(hover?.value).toContain("A line written with `@note:`");
  });

  it("says nothing on a layout that holds no element of its own name", async () => {
    const text = "layout hud {\n  meter { text \"HP\" }\n}\n";
    const hover = await hoverAt(text, "hud");
    expect(hover?.value ?? "").not.toContain("opens by itself");
  });
});
