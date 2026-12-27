import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";

const URI = "file://proj/main.sd";

const LAYOUTS = `layout menu {
  slot { page }
}
layout page {
  text "Page"
}
layout inventory {
  text "Bag"
}
`;

function issuesOn(line: string): string[] {
  const source = `${LAYOUTS}\nscene start\n  ${line}\n  Hello.\nend\n`;
  const lineIndex = source.split("\n").findIndex((text) => text === `  ${line}`);
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" }],
  });
  const result = compiler.compile({ textDocument: { uri: URI } });
  const documents = new SparkdownDocumentRegistry([]);
  documents.set({ textDocument: { uri: URI, text: source, version: 1, languageId: "sparkdown" } });
  const doc = documents.get(URI)!;
  return (result.program.diagnostics?.[URI] ?? [])
    .filter((d: any) => d.range.start.line === lineIndex)
    .map((d: any) => {
      const message = typeof d.message === "string" ? d.message : d.message.value;
      const from = doc.offsetAt(d.range.start);
      return `${d.severity === 1 ? "error" : "warning"} ${doc.read(from, doc.offsetAt(d.range.end))}: ${message}`;
    })
    .filter((issue: string) => !/: Cannot find (?:image|audio) named/.test(issue));
}

describe("a transition after `with` is an error on its name (I-2887)", () => {
  test.each([
    ["show", "[[show portrait hero with fade]]", "fade"],
    ["hide", "[[hide portrait over 1s with screenfade]]", "screenfade"],
    ["a bare picture line", "[[hero with fade]]", "fade"],
    ["an `animate` that names a picture", "[[animate backdrop dusk with screenflash]]", "screenflash"],
    ["open", "[[open inventory with fade]]", "fade"],
    ["close", "[[close inventory with fade]]", "fade"],
    ["open … to …", "[[open menu to page with fade]]", "fade"],
  ])("on %s: `%s`", (_label, line, name) => {
    expect(issuesOn(line)).toEqual([`error ${name}: \`${name}\` is a transition: write \`using ${name}\``]);
  });

  test.each([
    "[[show portrait hero with shake]]",
    "[[hide portrait over 1s with spin]]",
    "[[hero with shake]]",
    "[[animate backdrop with shake]]",
    "[[open inventory with shake]]",
    "[[close inventory with shake]]",
    "[[open menu to page with shake]]",
    "[[show portrait hero using fade over 2s with shake]]",
  ])("an animation after `with` has no issue: `%s`", (line) => {
    expect(issuesOn(line)).toEqual([]);
  });

  test("on an `animate` that names no picture, which takes no `using`, it asks for an animation", () => {
    expect(issuesOn("[[animate backdrop with screenflash]]").filter((issue) => issue.startsWith("error screenflash:"))).toEqual([
      "error screenflash: `screenflash` is a transition, and this line takes none: name an animation after `with`",
    ]);
  });

  test("on a line that already has a `using`, it asks to keep one transition", () => {
    expect(issuesOn("[[show portrait hero using fade over 2s with screenfade]]")).toEqual([
      "error screenfade: `screenfade` is a transition, and this line already has `using fade`: keep one transition, after `using`",
    ]);
  });

  test("a line with an unfinished `using` already has one, so a transition after `with` asks to keep one", () => {
    expect(issuesOn("[[show portrait hero with fade using]]").filter((issue) => issue.startsWith("error fade:"))).toEqual([
      "error fade: `fade` is a transition, and this line already has `using`: keep one transition, after `using`",
    ]);
  });

  test("an animation after `using` on `clear` gets no rewrite to `with`, which `clear` would refuse", () => {
    expect(issuesOn("[[clear inventory using shake]]").filter((issue) => issue.startsWith("error shake:"))).toEqual([]);
  });

  test("an instant `hide` with only a transition after `with` gets the transition error and no warning that the `with` is not seen", () => {
    expect(issuesOn("[[hide portrait with fade]]")).toEqual(["error fade: `fade` is a transition: write `using fade`"]);
  });

  test("an animation after `with` on `clear`, which plays none, is an error asking for the clause to be removed", () => {
    expect(issuesOn("[[clear inventory with shake]]").filter((issue) => issue.startsWith("error "))).toEqual([
      "error shake: `shake` is an animation, and `clear` plays no animation: remove `with shake`",
    ]);
  });

  test("on `clear`, which plays no animation, it asks for the clause to be removed", () => {
    expect(issuesOn("[[clear inventory with fade]]").filter((issue) => issue.startsWith("error fade:"))).toEqual([
      "error fade: `fade` is a transition, and `clear` plays no animation: remove `with fade`",
    ]);
  });

  test("a name after `with` that is neither kind is not found", () => {
    expect(issuesOn("[[show portrait hero with nothing_here]]")).toEqual([
      "warning nothing_here: Cannot find animation named `nothing_here`",
    ]);
  });
});
