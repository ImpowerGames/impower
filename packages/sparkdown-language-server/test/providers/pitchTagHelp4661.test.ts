// @vitest-environment node
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { complete } from "./completionHarness";

const LINE = "scene start\n  BUNNY: I said <pitch*=2>*no*</pitch>, and I meant it.\nend\n";

const hoverOn = async (needle: string) => {
  const uri = "file:///pitch.sd";
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri, text: LINE, version: 1, languageId: "sparkdown" } });
  const document = documents.get(uri)!;
  const hover = await getHover(
    document,
    documents.tree(uri),
    documents.annotations(uri),
    undefined,
    undefined,
    document.positionAt(LINE.indexOf(needle) + 2),
  );
  return hover && { value: (hover.contents as { value: string }).value, marked: document.getText(hover.range) };
};

const itemsAt = (text: string) => complete(`scene start\n  BUNNY: Say ${text}\nend\n`).items;

const insertedBy = (text: string, label: string) =>
  itemsAt(text).find((item) => item.label === label)?.textEdit;

describe("help for the pitch tags over a range (I-4661)", () => {
  it("says what <pitch*=N> multiplies", async () => {
    const hover = await hoverOn("<pitch*=2>");
    expect(hover?.marked).toBe("<pitch*=2>");
    expect(hover?.value).toContain("`<pitch*=N>`");
    expect(hover?.value).toContain("the rise and fall of the sentence, and what marks and capital letters add");
  });

  it("says that </pitch> ends either form", async () => {
    const hover = await hoverOn("</pitch>");
    expect(hover?.marked).toBe("</pitch>");
    expect(hover?.value).toContain("`</pitch>` ends `<pitch>` or `<pitch*>`.");
  });

  it("offers both forms and the closing tags after <, the closing tags last", () => {
    const items = itemsAt("<@0");
    const order = [...items].sort((a, b) => (a.sortText! < b.sortText! ? -1 : 1)).map(({ label }) => label);
    expect(order).toEqual(expect.arrayContaining(["pitch", "pitch*", "/pitch", "/speed"]));
    expect(order).not.toContain("/pitch*");
    expect(order).not.toContain("/wait");
    expect(order.indexOf("/pitch")).toBeGreaterThan(order.indexOf("pitch*"));
    expect(order.indexOf("/pitch")).toBeGreaterThan(order.indexOf("wavy"));
  });

  it("writes the value's = after pitch*, once, and replaces what is typed", () => {
    const typed = (from: number, to: number) => ({
      start: { line: 1, character: from },
      end: { line: 1, character: to },
    });
    expect(insertedBy("<@0", "pitch*")).toEqual({ range: typed(14, 14), newText: "pitch*=" });
    expect(insertedBy("<pitch*@0", "pitch*")).toEqual({ range: typed(14, 20), newText: "pitch*=" });
    expect(insertedBy("<pitch*@0=2>no", "pitch*")).toEqual({ range: typed(14, 20), newText: "pitch*" });
    expect(insertedBy("<pitch=2>no</pi@0", "/pitch")).toEqual({ range: typed(25, 28), newText: "/pitch" });
  });
});
