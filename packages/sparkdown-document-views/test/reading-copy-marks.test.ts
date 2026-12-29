import { describe, expect, it } from "vitest";
import ScreenplayParser from "../../sparkdown-screenplay/src/classes/ScreenplayParser";
import { generateScreenplayReadingCopy } from "../../sparkdown-screenplay/src/utils/generateScreenplayReadingCopy";
import { writtenParts } from "../../sparkdown/src/display/storyParts";

const readingCopy = (source: string) => generateScreenplayReadingCopy(new ScreenplayParser().parse(source));

const readAs = (source: string) =>
  new ScreenplayParser().parse(source).flatMap((token) => (token.styled ? [`${token.tag}: ${writtenParts(token.styled)}`] : []));

const expectCopy = (source: string, copy: string) => {
  expect(readingCopy(source)).toBe(`${copy}\n`);
  expect(readAs(`${copy}\n`)).toEqual(readAs(source));
};

const expectSame = (line: string) => expectCopy(`${line}\n`, line);

describe("reading copy: styling is written as the script writes it", () => {
  it.each([
    ["bold", "A *bold* word."],
    ["italics", "An /italic/ word."],
    ["strikethrough", "A -struck- word."],
    ["centring", "^centred^"],
    ["underline", "An _u_ here."],
    ["a sung lyric", "~~/La la la/~~"],
    ["shaking", "A ::shaky:: word."],
  ])("writes %s as its mark", (_name, line) => {
    expectSame(line);
  });

  it.each([
    ["a mark that fills another mark", "*/both/*"],
    ["a mark that starts inside another mark", "*/one/ and more*"],
    ["a mark that ends inside another mark", "*more and _one_*"],
  ])("writes %s as both marks", (_name, line) => {
    expectSame(line);
  });

  it("keeps a tag the author wrote as a tag, beside a letter and beside a mark", () => {
    expectSame("A <b>wo</b>rd and <s>st</s>ruck.");
    expectSame("A *w*<b>o</b> here.");
    expectSame("All <s>struck</s> out.");
  });

  it("keeps pitch tags with the value the author wrote", () => {
    expectSame("She says <pitch*=1.50>*no*</pitch> and <pitch=-3>goes</pitch>.");
  });

  it("keeps raw text inside a fence longer than any backtick run it holds", () => {
    expectSame("Raw `*not bold*` here.");
    expectSame("Raw ``one ` tick`` here.");
    expectSame("Bold *with `raw * text` inside* it.");
  });

  it("keeps a visible tilde at the end of a wave", () => {
    expectSame("~~hum along~~\\~");
    expectSame("~~/hum along~/~~");
  });

  it("keeps the backslash that makes a mark plain text", () => {
    expectSame("A \\*plain\\* word and a *bold \\* star*.");
  });

  it("writes tags where a removed command leaves a mark touching text that would stop it", () => {
    expectCopy("wo[[show x]]*rd*\n", "wo<b=1>rd</b>");
    expectCopy("*yes*[[show x]]*more*\n", "<b=1>yes</b>*more*");
    expectCopy("*yes[[show x]]*\n", "*yes*");
  });

  it("escapes a plain mark that a pair written as tags would let open", () => {
    expectCopy("A *say \\*wo *x*[[show x]]*rd* z\n", "A \\*say \\*wo <b=1>x</b>*rd* z");
  });

  it("writes marks in every kind of line", () => {
    const out = readingCopy(
      `^: *Title*\n\n$: INT. /ROOM/ - DAY\n\nBUNNY:\n  Say *no*.\n  (/softly/)\n\n%: -CUT- TO:\n\n+ *Go* now\n`,
    );
    expect(out).toContain("^: *Title*\n");
    expect(out).toContain("$: INT. /ROOM/ - DAY\n");
    expect(out).toContain("\n  Say *no*.\n");
    expect(out).toContain("\n  (/softly/)\n");
    expect(out).toContain("%: -CUT- TO:\n");
    expect(out).toContain("+ [*Go* now]\n");
  });
});
