import { describe, expect, test } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents";
import { innermostNodeAt } from "../../src/compiler/syntax";

const SOURCES: Record<string, string> = {
  "a whole script": `store trust = 0
const LIMIT = 3 -- note

define hero as character with
  name = "Hero"
end

scene intro
  local seen: number = 1
  HERO: {seen} and <b>more</b>.
  branch inner
    choose
      * Go
        Went.
      + Stay {trust > 1}
    then
      label after
      -> intro
    end
  end
end

function add(a: number, b)
  for i, v in pairs(a) do
    if v then local x = v elseif b then print("x" .. i) else return end
  end
  repeat local y = 1 until y == 1
  return a + b
end

layout main with
  box b:
    button "Go" @click={ local z = 1 }
end
`,
  "a half-typed script": `function f(a,
  local x =
  if x then
    local y = {
end
scene
  branch b
  local 
end end
-> `,
  "blank lines around a line": "\n\n  Line.  \n\n",
  "an empty script": "",
};

const spanOf = ({ name, from, to }: { name: string; from: number; to: number }) => `${name} ${from}-${to}`;

describe("innermostNodeAt", () => {
  test.each(Object.entries(SOURCES))("finds the node the tree resolves at every offset of %s", (_, text) => {
    const uri = "file:///main.sd";
    const documents = new SparkdownDocumentRegistry(["declarations"]);
    documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
    const tree = documents.tree(uri)!;
    const offsets = Array.from({ length: text.length + 1 }, (_, offset) => offset);
    expect(offsets.map((offset) => spanOf(innermostNodeAt(tree, offset)))).toEqual(
      offsets.map((offset) => spanOf(tree.resolveInner(offset, 1))),
    );
  });
});
