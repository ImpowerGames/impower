import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test } from "vitest";
import { canRename } from "../../src/utils/providers/canRename";
import { getSymbol } from "../../src/utils/providers/getSymbol";
import { compileProject, labelsAt } from "./completionHarness";

const URI = "file:///slot-name.sd";
const SOURCE = `component tile {
  box {
    slot footer
    row.wide
  }
}

layout sheet {
  tile {
    fill footer { text "x" }
  }
}
`;

const documents = new SparkdownDocumentRegistry(["references"]);
documents.set({ textDocument: { uri: URI, text: SOURCE, version: 1, languageId: "sparkdown" } });
const document = documents.get(URI)!;
const tree = documents.tree(URI)!;
const inside = (needle: string, word: string) =>
  document.positionAt(SOURCE.indexOf(needle) + needle.indexOf(word) + 1);

describe("the name of a slot in the language server (I-3853)", () => {
  test.each(["slot footer", "fill footer"])("the name in `%s` is looked up as a slot's name", (line) => {
    const { symbol, nameRange } = getSymbol(document, tree, inside(line, "footer"));
    expect(symbol?.name).toBe("LuauSparkleSlotName");
    expect(document.getText(nameRange!)).toBe("footer");
  });

  test("renaming one end of a slot and its fill is not offered, and a class still renames", () => {
    expect(canRename(document, tree, inside("slot footer", "footer"))).toBeNull();
    expect(canRename(document, tree, inside("fill footer", "footer"))).toBeNull();
    expect(canRename(document, tree, inside("row.wide", "wide"))).not.toBeNull();
  });

  test("the name refers to no style or layer of that name", () => {
    const ids: string[] = [];
    const references = documents.annotations(URI).references.iter();
    while (references.value) {
      ids.push(...(references.value.type.symbolIds ?? []));
      references.next();
    }
    expect(ids).toContain("style.wide");
    expect(ids).not.toContain("style.footer");
    expect(ids).not.toContain("layer.footer");
    expect(ids).toContain("component.tile.box.slot footer");
    expect(ids).toContain("layout.sheet.tile.fill footer");
  });

  test("elements are offered where a line starts, and neither keyword is named among the project's elements", () => {
    const program = compileProject(`${SOURCE}\nscene start\nend\n`);
    const labels = labelsAt("layout page {\n  bag { slot side }\n  @0\n}\n", { program });
    expect(labels).toContain("bag");
    expect(labels).not.toContain("side");
    expect(labels).not.toContain("fill");
  });
}, 120000);
