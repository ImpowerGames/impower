import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { compileProject, complete } from "./completionHarness";

let version = 0;

const hoverOn = async (marked: string) => {
  const line = marked.replace("|", "");
  const text = `scene start\n  ${line}\nend\n`;
  const index = text.indexOf(line) + marked.indexOf("|");
  const uri = `file:///directiveClause${++version}.sd`;
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri, text, version, languageId: "sparkdown" } });
  const document = documents.get(uri)!;
  const hover = await getHover(
    document,
    documents.tree(uri),
    documents.annotations(uri),
    undefined,
    undefined,
    document.positionAt(index),
  );
  return hover
    ? { value: (hover.contents as { value: string }).value, marked: document.getText(hover.range) }
    : null;
};

const clausesAt = (source: string) =>
  complete(source.replace("|", "@0")).items.filter((item) => item.labelDetails?.description === "clause");

const described = (item: { documentation?: unknown } | undefined) =>
  (item?.documentation as { value?: string } | undefined)?.value;

const VALUES: Record<string, string> = {
  after: "1s",
  over: "1s",
  ease: "linear",
  using: "fade",
  with: "shake",
  at: "left",
  to: "left",
  morph: "talk",
};

const TIMED = ["after", "ease", "over", "wait"];
const LAYOUT = [...TIMED, "using", "with"];
const REPEATED = [...LAYOUT, "loop", "once"];
const SHOWN = [...REPEATED, "at", "morph", "mute"];
const SOUND = ["after", "loop", "mute", "now", "once", "over", "to", "unmute"];

const without = (clauses: string[], clause: string) => clauses.filter((offered) => offered !== clause);

const OFFERS: [string, string[]][] = [
  ["[[open banner |]]", LAYOUT],
  ["[[open menu to banner |]]", LAYOUT],
  ["[[close banner |]]", LAYOUT],
  ["[[open banner with shake |]]", REPEATED],
  ["[[open menu to banner with shake |]]", REPEATED],
  ["[[close banner with shake |]]", REPEATED],
  ["[[open banner using fade with shake |]]", without(REPEATED, "using")],
  ["[[open banner with shake using fade |]]", without(LAYOUT, "using")],
  ["[[open banner with shake loop |]]", without(REPEATED, "loop")],
  ["[[open banner with shake loop with spin |]]", REPEATED],
  ["[[open banner | with shake]]", LAYOUT],
  ["[[clear textstream |]]", ["wait"]],
  ["[[load Chapter2 |]]", ["using", "wait"]],
  ["[[play intro |]]", ["loop", "mute", "using"]],
  ["[[show portrait hero |]]", SHOWN],
  ["[[hero |]]", SHOWN],
  ["[[hide portrait |]]", LAYOUT],
  ["[[animate portrait |]]", [...TIMED, "morph", "loop", "mute", "once", "to", "with"]],
  ["((play music theme |))", SOUND],
  ["((stop music |))", SOUND],
];

describe("each clause of a directive is described in completion and hover (I-4860)", { timeout: 60_000 }, () => {
  it.each(OFFERS)("%s describes every clause it offers, and hovering the word says the same", async (source, clauses) => {
    const items = clausesAt(source);
    expect(items.map((item) => item.label).sort()).toEqual([...clauses].sort());
    for (const item of items) {
      const value = source.startsWith("((") && item.label === "to" ? "0.5" : VALUES[item.label];
      const written = source.replace("|", `|${item.label}${value ? ` ${value}` : ""}`);
      expect(described(item), written).toBeTruthy();
      expect(await hoverOn(written), written).toEqual({ value: described(item), marked: item.label });
    }
  });

  it("describes a clause while it is being typed", () => {
    expect(described(clausesAt("[[open banner wa|]]").find((item) => item.label === "wait"))).toBeTruthy();
  });

  it.each([
    ["[[open banner with shake lo|]]", "loop", true],
    ["[[close banner with shake on|]]", "once", true],
    ["[[open banner lo|]]", "loop", false],
    ["[[open banner mo|]]", "morph", false],
    ["[[clear textstream ov|]]", "over", false],
    ["[[load Chapter2 af|]]", "after", false],
  ])("%s offers `%s` while it is being typed: %s", (source, clause, offered) => {
    expect(clausesAt(source).some((item) => item.label === clause)).toBe(offered);
  });

  it.each(["[[open banner w|ait]]", "[[close banner w|ait]]", "[[show portrait hero w|ait]]"])(
    "%s says what `wait` holds, as the guide does",
    async (source) => {
      const hover = await hoverOn(source);
      expect(hover?.marked).toBe("wait");
      expect(hover?.value).toContain("until the longest motion the line plays has ended");
      expect(hover?.value).toContain("With words after it, it holds the words; otherwise it holds the end of the line");
      expect(hover?.value).toContain("A line with only directives and no `wait` moves on at once");
    },
  );

  it("describes `to` by the line it is on", async () => {
    const source =
      "layout menu {\n  slot { settings }\n}\nlayout settings {\n  text \"Hi\"\n}\nscene start\n  [[open menu |]]\nend\n";
    const program = compileProject(source.replace("|", ""));
    const path = complete(source.replace("[[open menu |]]", "[[open menu @0]]"), { program }).items.find(
      (item) => item.label === "to",
    );
    expect(described(path)).toContain("inside the one before it");
    expect(await hoverOn("[[open menu |to settings]]")).toEqual({ value: described(path), marked: "to" });
    expect((await hoverOn("[[open menu to settings |to controls wait]]"))?.value).toBe(described(path));
    expect((await hoverOn("[[animate backdrop |to left]]"))?.value).toContain("framing");
    expect((await hoverOn("((fade music |to 0.5))"))?.value).toContain("level");
  });

  it("describes `wait` on a sound line, where completion does not offer it", async () => {
    expect((await hoverOn("((play music theme over 1s |wait))"))?.value).toContain("Holds the rest of the line");
  });

  it.each(["[[open banner with shake |loop wait]]", "[[close banner with shake |once]]"])(
    "%s describes the word as the animation's",
    async (source) => {
      expect((await hoverOn(source))?.value).toContain("the animation of the `with` it is written after");
    },
  );

  it("says that `loop` repeats on an `open` line and plays one time on a `close` line", async () => {
    expect((await hoverOn("[[open banner with shake |loop]]"))?.value).toContain("without end");
    expect((await hoverOn("[[close banner with shake |loop]]"))?.value).toContain("plays through one time");
  });

  it("describes a clause from its end, and every `with` of a line", async () => {
    expect((await hoverOn("[[open banner wait|]]"))?.marked).toBe("wait");
    expect((await hoverOn("[[hero with shake |with spin]]"))?.marked).toBe("with");
  });

  it.each(["[[open |banner wait]]", "[[open banner over |1s]]", "[[play intro |with fade]]", "((play music theme |using fade))"])(
    "%s has no clause description there",
    async (source) => {
      expect(await hoverOn(source)).toBeNull();
    },
  );
});
