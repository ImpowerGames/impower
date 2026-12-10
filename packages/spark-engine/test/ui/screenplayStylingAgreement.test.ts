import { describe, expect, test } from "vitest";
import ScreenplayParser from "../../../sparkdown-screenplay/src/classes/ScreenplayParser";
import ScreenplayTypesetter from "../../../sparkdown-screenplay/src/classes/ScreenplayTypesetter";
import type { PageLine } from "../../../sparkdown-screenplay/src/types/DocumentSpan";
import { type Cell, renderedBeat, script, show } from "./harness/displayStyleHarness";
import {
  CHOICE_CORPUS,
  CORPUS,
  PAIRING_LINES,
  cellsBetween,
  treeReading,
} from "./harness/displayStylingCorpus";

const UNPRINTED_STYLES = new Set(["wavy", "shaky", "raw"]);
const VALUE_COLOR = "#808080";

const printable = (cells: Cell[], centered = true): Cell[] =>
  cells.map(({ char, style }) => ({
    char,
    style: style
      .split(" ")
      .filter((s) => s && !UNPRINTED_STYLES.has(s) && (centered || s !== "centered"))
      .join(" "),
  }));

const visible = (cells: Cell[], centered = true): string =>
  show(printable(cells, centered).filter(({ char }) => !/\s/.test(char)));

const printedLines = (source: string): PageLine[] =>
  new ScreenplayTypesetter()
    .compose(new ScreenplayParser().parse(source))
    .flatMap((span) =>
      "lines" in span
        ? span.lines
        : span.tag === "dual"
          ? [...(span.positions.l ?? []), ...(span.positions.r ?? [])]
          : [],
    );

const printedCells = (lines: PageLine[]): Cell[] => {
  const cells: Cell[] = [];
  for (const line of lines) {
    let inValue = false;
    for (const run of line.content) {
      const style = [
        run.bold ? "bold" : "",
        run.italic ? "italic" : "",
        run.underline ? "underline" : "",
        run.strike ? "strike" : "",
        run.align === "center" ? "centered" : "",
      ]
        .filter(Boolean)
        .sort()
        .join(" ");
      if (run.color === VALUE_COLOR) {
        if (!inValue) {
          for (const char of "plain") cells.push({ char, style });
        }
        inValue = true;
        continue;
      }
      inValue = false;
      for (const char of run.text) cells.push({ char, style });
    }
  }
  return cells;
};

const BODY_TAGS = new Set([
  "action",
  "dialogue_character",
  "dialogue_parenthetical",
  "dialogue_content",
]);

describe("the screenplay prints display lines styled as the player renders them", () => {
  test.each(CORPUS.map((c) => [c.label, c] as const))("%s", async (_label, c) => {
    const source = script(c.body);
    const cellsOf = await renderedBeat(source);
    const centered = !c.parts?.some((part) => part.aligned);
    const rendered = (c.parts ?? []).flatMap((part) => cellsOf(part.target));
    const printed = printedCells(printedLines(source).filter((line) => BODY_TAGS.has(line.tag)));
    expect(visible(printed, centered)).toBe(visible(rendered, centered));
  });
});

describe("the screenplay prints the mark pairing corpus as the grammar reads it", () => {
  test("every line", () => {
    const mismatches: { line: string; grammar: string; printed: string }[] = [];
    for (const line of PAIRING_LINES) {
      const source = script(line);
      const from = source.indexOf(line, source.indexOf("scene start"));
      const grammar = visible(cellsBetween(treeReading(source), source, from, from + line.length).tree);
      const printed = visible(
        printedCells(printedLines(source).filter((printedLine) => printedLine.tag === "action")),
      );
      if (printed !== grammar) mismatches.push({ line, grammar, printed });
    }
    expect(mismatches).toEqual([]);
  });
});

describe("the screenplay prints the title page as the grammar reads it", () => {
  test("a front matter value's spans are styled, and a span with no closer runs to the end of its line", () => {
    const source = `---\ntitle:\n  **_THE TITLE_**\nnotes:\n  *Open note\n  ends here*\n---\n\n${script("Hi")}`;
    const [meta] = new ScreenplayTypesetter().compose(new ScreenplayParser().parse(source));
    const lines = meta?.tag === "meta" ? Object.values(meta.positions).flat() : [];
    const shown = (tag: string) =>
      lines
        .filter((line) => line.tag === tag)
        .map((line) => show(printedCells([line])))
        .filter(Boolean);
    expect(shown("meta:title")).toEqual(["[bold centered underline: THE TITLE]"]);
    expect(shown("meta:notes")).toEqual(["[bold: Open note]", "ends here*"]);
  });
});

describe("the screenplay prints a glued alternator's arms", () => {
  const printedAction = (line: string) =>
    show(printedCells(printedLines(script(line)).filter((printedLine) => printedLine.tag === "action")));

  test("a tag opened in an arm ends with its arm, as a span in an arm does", () => {
    expect(printedAction("A .. cycle|<b>one|two .. end")).toBe(printedAction("A .. cycle|*one|two .. end"));
    expect(printedAction("A .. cycle|<b>one|two .. end")).not.toBe(printedAction("A .. cycle|one|two .. end"));
    expect(printedAction("A .. cycle | <b>one | two .. end")).toBe(printedAction("A .. cycle | *one | two .. end"));
    expect(printedAction("A .. cycle | <b> one | two .. end")).toBe(printedAction("A .. cycle | *one | two .. end"));
  });

  test("a tag the line opened before the alternator and an arm closes is open again in the next arm", () => {
    expect(printedAction("A <b>x .. cycle | one</b> | two .. after")).toBe(
      printedAction("A <b>x .. cycle | one | two .. after"),
    );
  });

  test("a tag opened before a beat break or a chain is not open in the alternator after it", () => {
    expect(printedAction("A <b>First > Second .. cycle | one</b> | two .. after")).toBe(
      printedAction("A <b>First > Second .. cycle | one | two .. after"),
    );
    expect(printedAction("A <b>First \\ Second .. cycle | one</b> | two .. after")).toBe(
      printedAction("A <b>First \\ Second .. cycle | one | two .. after"),
    );
  });

  test("a span's tag before the alternator is restored after an arm, as the tags inside it leave it", () => {
    expect(printedAction("A ^foo <align=left>bar^ .. cycle | one</align> | two .. after")).toBe(
      printedAction("A ^foo <align=left>bar^ .. cycle | one | two .. after"),
    );
  });

  test("a tag in a speaker's cue is not open in the dialogue's alternator", () => {
    const printedDialogue = (line: string) =>
      show(printedCells(printedLines(script(line)).filter((printedLine) => printedLine.tag === "dialogue_content")));
    expect(printedDialogue("<b>ALICE: Hi .. cycle | one</b> | two .. after")).toBe(
      printedDialogue("ALICE: Hi .. cycle | one | two .. after"),
    );
  });

  test("a tag opened before a block comment that runs across lines is open again after an arm that closes it", () => {
    expect(printedAction("A <b>First /* draft\n  note */ .. cycle | one</b> | two .. after")).toBe(
      printedAction("A <b>First /* draft\n  note */ .. cycle | one | two .. after"),
    );
  });

  test("in choice text a tag opened before a suppression, a span or a comment is open again after an arm that closes it", () => {
    const printedChoice = (text: string) =>
      show(
        printedCells(
          printedLines(script(`choose\n    + ${text}\n      Done.\n  end`)).filter((printedLine) => printedLine.tag === "choice"),
        ),
      );
    for (const before of ["a [b] c", "*a*", "a /* c */"]) {
      expect(printedChoice(`Go <b>${before} .. cycle | one</b> | two .. after`)).toBe(
        printedChoice(`Go <b>${before} .. cycle | one | two .. after`),
      );
    }
  });

  test("in choice text a span's tag that a suppression closes is open again after it, as the tags inside the span leave it", () => {
    const printedChoice = (text: string) =>
      show(
        printedCells(
          printedLines(script(`choose\n    + ${text}\n      Done.\n  end`)).filter((printedLine) => printedLine.tag === "choice"),
        ),
      );
    expect(printedChoice("A ^foo <align=left>bar^ [</align> baz] qux")).toBe(
      "+ A [centered: foo ]bar[centered:  [] baz[centered: ] qux]",
    );
    expect(printedChoice("A ^foo <align=left>bar [</align> baz] qux")).toBe(
      "+ A [centered: foo ]bar[centered:  [] baz[centered: ] qux]",
    );
    expect(printedChoice("A ^foo <align=left>bar^ [</align> baz] .. cycle | one</align> | two .. qux")).toBe(
      "+ A [centered: foo ]bar[centered:  [] baz[centered: ] {one|two} qux]",
    );
  });

  test("both restores read a line's tags the same way: a span's tags end at a chain, a cue's span is not open in its dialogue, and a suppression undoes its own tags around a span", () => {
    expect(printedAction("A ^foo <align=left>bar \\ Second .. cycle | one</align> | two .. after")).toBe(
      printedAction("A ^foo <align=left>bar \\ Second .. cycle | one | two .. after"),
    );
    const printedDialogue = (line: string) =>
      show(printedCells(printedLines(script(line)).filter((printedLine) => printedLine.tag === "dialogue_content")));
    expect(printedDialogue("^ALICE^: Hi .. cycle | one</align> | two .. after")).toBe(
      printedDialogue("^ALICE^: Hi .. cycle | one | two .. after"),
    );
    const printedChoice = (text: string) =>
      show(
        printedCells(
          printedLines(script(`choose\n    + ${text}\n      Done.\n  end`)).filter((printedLine) => printedLine.tag === "choice"),
        ),
      );
    expect(printedChoice("Go [<b>a] *b* c .. cycle | one</b> | two .. d")).toBe(
      printedChoice("Go [<b>a] *b* c .. cycle | one | two .. d"),
    );
    expect(printedChoice("Go ^a [b^ c] d .. cycle | one</align> | two .. e")).toBe(
      printedChoice("Go ^a [b^ c] d .. cycle | one | two .. e"),
    );
  });
});

describe("the screenplay prints choice text as the grammar reads it", () => {
  test.each(CHOICE_CORPUS)("%s", (text) => {
    const source = script(`choose\n    + ${text}\n      Done.\n  end`);
    const from = source.indexOf(`+ ${text}`) + 2;
    const grammar = cellsBetween(treeReading(source), source, from, from + text.length).tree;
    const [choice] = printedLines(source).filter((line) => line.tag === "choice");
    const printed = printedCells([choice!]);
    expect(printed.slice(0, 2).map(({ char }) => char).join("")).toBe("+ ");
    expect(visible(printed.slice(2))).toBe(visible(grammar));
  });
});
