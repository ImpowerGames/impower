import { test } from "vitest";
import { complete, compileProject } from "./completionHarness";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
const heads = [
  'text "hi" S', 'button "Go" S', 'row S', 'button "Go" #width=1 S', 'button "Go" @click=save S',
  'button "Go" @click={ x = 1 } S', 'button "Go" S {', 'button "Go" S { text "x" }', 'row {S', 'S', 'button "a S"',
  'button "Go" S=save', 'button "Go"\n      S', 'button\n      .wide\n      S', 'button "Go"; S', 'button "Go" @click={ S }', 'button "Go" @click=S',
  'stat_row("a", 1) S', 'card S', 'if x then S', 'row -- S', 'text {S}', 'text "a {S}"', 'button #value={S}', 'row; button S', 'row { button S }', 'button.wide S', 'button S "Go"',
];
test("probe", () => {
  const program = compileProject("component stat_row(label, value) {\n  text \"x\"\n}\ncomponent card(title) {\n text \"x\"\n}\n");
  const out: string[] = [];
  for (const wrap of ["layout"]) for (const head of heads) for (const s of ["#", "#ch", "@", "@cl"]) {
    const src = `${wrap} hud {\n    ${head.replace("S", s + "@0")}\n}\n`;
    let r: string;
    try {
      const c = complete(src, { program, at: "0", trigger: s.length === 1 ? s : undefined });
      r = `${c.labels.length} ${c.labels.slice(0, 4).join(",")}`;
    } catch (e) { r = "ERR " + (e as Error).message; }
    const text = src.replace("@0", ""); const off = src.indexOf("@0");
    const d = new SparkdownDocumentRegistry(["characters"]);
    d.set({ textDocument: { uri: "file:///a.sd", text, version: 1, languageId: "sparkdown" } });
    const st = getStack(d.tree("file:///a.sd")!, off, -1).map((n) => n.name).slice(0, 5).join("<");
    out.push(`${JSON.stringify(head)} ${s} => ${r}   [${st}]`);
  }
  console.log(out.join("\n"));
}, 120000);
