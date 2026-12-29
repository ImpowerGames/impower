import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { misplacedSwap, SWAP_VALUES } from "@impower/sparkdown/src/compiler/syntax";
import { describe, expect, test } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { SWAP_PROP_DOCUMENTATION } from "../../src/utils/providers/swapPropHelp";
import { accept, completeAt } from "./braceCompletionHarness";

const inLayout = (head: string) => `layout phone {
  ${head}
}
`;

const inScene = (line: string) => `scene start
  ${line}
end
`;

let version = 0;

const hoverAt = async (text: string, needle: string) => {
  const uri = `file:///swap${++version}.sd`;
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri, text, version, languageId: "sparkdown" } });
  const document = documents.get(uri)!;
  const hover = await getHover(
    document,
    documents.tree(uri),
    documents.annotations(uri),
    undefined,
    undefined,
    document.positionAt(text.indexOf(needle) + 1),
  );
  return hover ? { value: (hover.contents as { value: string }).value, marked: document.getText(hover.range) } : null;
};

const documented = (source: string, trigger?: string) =>
  Object.fromEntries(
    completeAt(source, undefined, trigger).map((item) => [item.label, (item.documentation as { value: string } | undefined)?.value]),
  );

describe("`#swap` in the editor (#3802)", () => {
  test.each([
    "page #| { slot { home | settings } }",
    "cast #| { template.actor { portrait { image } } }",
    "stream.log #| { template #kind=dialogue { text } }",
    "page #sw| { slot }",
  ])("is offered after `#`, described: %s", (head) => {
    expect(documented(inLayout(head), "#")["swap"]).toBe(SWAP_PROP_DOCUMENTATION);
  });

  test.each([
    "page #swap=| { slot }",
    "cast #swap=| { template.actor { image } }",
    "stream.log #swap=| { template #kind=dialogue { text } }",
  ])("offers its two values after `=`, described: %s", (head) => {
    expect(documented(inLayout(head))).toEqual(SWAP_VALUES);
  });

  test("is not offered on a slot, whose element it goes on", () => {
    const offered = documented(inLayout("page { slot #| { home | settings } }"), "#");
    expect(Object.keys(offered)).not.toContain("swap");
    expect(Object.keys(offered)).toContain("clear");
  });

  test.each([
    ["on a slot", inLayout("page { slot #swap=| { home | settings } }")],
    ["in the words of a line", inScene("Check #swap=|")],
    ["in a character's words", inScene("MIA: Check #swap=|")],
    ["in a statement", inScene("& x = #swap=|")],
  ])("its values are not offered %s", (_place, source) => {
    const offered = Object.keys(documented(source));
    expect(offered).not.toContain("together");
    expect(offered).not.toContain("wait");
  });

  test("a value typed in part is replaced whole", () => {
    const source = inLayout("page #swap=wa|x { slot }");
    const [item] = completeAt(source, undefined);
    expect(accept(source, item!).text).toBe(inLayout("page #swap=wait { slot }"));
  });

  test("a hover on the prop describes it, and one on a value describes the value", async () => {
    const source = inLayout("page #swap=wait { slot { home | settings } }");
    expect(await hoverAt(source, "#swap")).toEqual({ value: SWAP_PROP_DOCUMENTATION, marked: "#swap=wait" });
    expect(await hoverAt(source, "wait")).toEqual({ value: SWAP_VALUES.wait, marked: "wait" });
    expect(await hoverAt(inLayout("page #swap=together { slot }"), "together")).toEqual({
      value: SWAP_VALUES.together,
      marked: "together",
    });
  });

  test("a live value has the prop's own hover", async () => {
    expect((await hoverAt(inLayout("page #swap={mode} { slot }"), "#swap"))?.value).toBe(SWAP_PROP_DOCUMENTATION);
  });

  test("a hover on a slot's `#swap` says where it applies", async () => {
    expect((await hoverAt(inLayout("page { slot #swap=wait }"), "#swap"))?.value).toBe(misplacedSwap().message.value);
  });
});
