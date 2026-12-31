import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { renderedBeat, script } from "./harness/displayStyleHarness";
import { createHarness } from "./harness/uiTestHarness";

const BOLD = ["bold"];
const ITALIC = ["italic"];

type Run = { text: string; classes?: string[]; style?: Record<string, unknown> };

const runs = (beat: Instructions, target: string): Run[] => {
  const out: Run[] = [];
  for (const event of beat.text?.[target] ?? []) {
    const classes = event.classes?.length ? event.classes : undefined;
    const style = event.style && Object.keys(event.style).length ? event.style : undefined;
    const previous = out.at(-1);
    if (
      previous &&
      JSON.stringify(previous.classes) === JSON.stringify(classes) &&
      JSON.stringify(previous.style) === JSON.stringify(style)
    ) {
      previous.text += event.text;
    } else {
      out.push({
        text: event.text,
        ...(classes ? { classes } : {}),
        ...(style ? { style } : {}),
      });
    }
  }
  return out;
};

const actionBeat = async (body: string, values?: string) => (await renderedBeat(script(body, values))).beat;

const actionRuns = async (body: string, values?: string) => runs(await actionBeat(body, values), "action");

describe("a plain Luau string shows its characters as written (I-3276)", () => {
  test.each([
    ['"<b>Ace</b>"', "<b>Ace</b>"],
    ["'*Ace*'", "*Ace*"],
    ["`/Ace/`", "/Ace/"],
    ['"_Ace_ ^and^ -Ace-"', "_Ace_ ^and^ -Ace-"],
    ['"a \\\\ b"', "a \\ b"],
  ])("Calls you {%s} here. shows the string's characters", async (luau, shown) => {
    expect(await actionRuns(`Calls you {${luau}} here.`)).toEqual([{ text: `Calls you ${shown} here.` }]);
  });

  test("a stored string with a tag shows the tag as text", async () => {
    expect(await actionRuns("Calls you {nickname} here.", 'store nickname = "<b>Ace</b>"\n')).toEqual([
      { text: "Calls you <b>Ace</b> here." },
    ]);
  });

  test("a directive written in a string plays nothing and shows as text", async () => {
    const beat = await actionBeat('Look {"[[show portrait hero]]"} here.');
    expect(runs(beat, "action")).toEqual([{ text: "Look [[show portrait hero]] here." }]);
    expect(beat.image ?? {}).toEqual({});
  });

  test("what display writes shows as written", async () => {
    expect(await actionRuns('{display("*Ace*")}')).toEqual([{ text: "*Ace*" }]);
  });
});

describe("a story-text literal carries its marks and tags into the line (I-3276)", () => {
  test("a stored literal with a tag renders its text in bold", async () => {
    expect(await actionRuns("Calls you {nickname} here.", "store nickname = @`<b>Ace</b>`\n")).toEqual([
      { text: "Calls you " },
      { text: "Ace", classes: BOLD },
      { text: " here." },
    ]);
  });

  test("a literal's marks style its text", async () => {
    expect(await actionRuns("A {@`/soft/`} word.")).toEqual([
      { text: "A " },
      { text: "soft", classes: ITALIC },
      { text: " word." },
    ]);
  });

  test("a braced alternator's chosen literal styles its text", async () => {
    expect(await actionRuns('A {queue | @`*one*` | "two" end} end')).toEqual([
      { text: "A " },
      { text: "one", classes: BOLD },
      { text: " end" },
    ]);
  });

  test("a literal interpolates a value as plain text", async () => {
    expect(
      await actionRuns("Hi {greeting}.", 'store name = "*Mia*"\nstore greeting = @`*dear* {name}`\n'),
    ).toEqual([{ text: "Hi " }, { text: "dear", classes: BOLD }, { text: " *Mia*." }]);
  });
});

describe("a layout matches story text by its text and look (I-3276)", () => {
  test("a match on a literal takes the case written with the same literal", async () => {
    const h = createHarness(
      [
        "store status = @`*ok*`",
        "layout sheet {",
        "  match status do",
        "  case @`ok`",
        '    text "Plain"',
        "  case @`*ok*`",
        '    text "Good"',
        "  else",
        '    text "Other"',
        "  end",
        "}",
        "",
      ].join("\n"),
      0,
      { reactive: true },
    );
    await h.ready;
    const texts = h
      .snapshotFiltered("ui/create")
      .filter((message: any) => message.params?.type === "span")
      .map((message: any) => message.params?.content?.text);
    expect(texts).toContain("Good");
    expect(texts).not.toContain("Plain");
    expect(texts).not.toContain("Other");
  });

  test("a match takes the case whose literal shows the same text as the value joined from a string", async () => {
    const h = createHarness(
      [
        "store status = @`a ` .. \"`\" .. @` b`",
        "layout sheet {",
        "  match status do",
        "  case @`a \\` b`",
        '    text "Matched"',
        "  else",
        '    text "Missed"',
        "  end",
        "}",
        "",
      ].join("\n"),
      0,
      { reactive: true },
    );
    await h.ready;
    const texts = h
      .snapshotFiltered("ui/create")
      .filter((message: any) => message.params?.type === "span")
      .map((message: any) => message.params?.content?.text);
    expect(texts).toContain("Matched");
    expect(texts).not.toContain("Missed");
  });
});

describe("story text bound into a layout's text keeps its breaks and the markup around it (I-3276)", () => {
  const spans = async (source: string) => {
    const h = createHarness(source, 0, { reactive: true });
    await h.ready;
    return h
      .snapshotFiltered("ui/create")
      .filter((message: any) => message.params?.content?.text !== undefined)
      .map((message: any) => ({
        text: message.params.content.text,
        name: message.params.name ?? "",
        style: message.params.style ?? {},
      }));
  };

  test("a <br> in bound story text breaks the line", async () => {
    const created = await spans('store s = @`a<br>b`\nreplace layout main {\n  text "{s}"\n}\n');
    expect(created.map((span: { text: string }) => span.text)).toContain("a\nb");
  });

  test("markup written around a bound story-text value styles it too", async () => {
    const created = await spans('store label = @`<i>hi</i>`\nreplace layout main {\n  text "<b>{label}</b>"\n}\n');
    const hi = created.find((span: { text: string }) => span.text === "hi");
    expect(hi?.name.split(" ")).toEqual(["bold", "italic"]);
  });
});
