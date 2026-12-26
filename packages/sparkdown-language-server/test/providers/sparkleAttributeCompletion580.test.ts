import { SPARKLE_EVENTS } from "@impower/sparkdown/src/compiler/syntax";
import { describe, expect, test } from "vitest";
import { accept, completeAt } from "./braceCompletionHarness";
import { compileProject } from "./completionHarness";

const inLayout = (body: string) => `layout hud {\n  ${body}\n}\n`;

const inReplyStream = (template: string) => inLayout(`reply { text }\n  stream {\n    ${template}\n  }`);

const replyProgram = compileProject(inReplyStream("template.bubble #from=reply"));

const labels = (source: string, trigger?: string) =>
  completeAt(source, undefined, trigger).map((item) => item.label);

describe("event completion after `@` on an element (I-580)", () => {
  test.each([
    'button "Go" @|',
    "row @|",
    'button @| "Go"',
    'button "Go" #width=1 @|',
    'button "Go" @focus=save @|',
    'button "Go" @focus={ x = 1 } @|',
    "row { button @| }",
    'button "Go"\n    @|',
    "button\n    .wide\n    @|",
  ])("%s offers every event Sparkle dispatches", (body) => {
    expect(labels(inLayout(body), "@")).toEqual([...SPARKLE_EVENTS]);
  });

  test.each(["screen", "component"])("a %s offers them too", (kind) => {
    expect(labels(`${kind} hud {\n  button "Go" @|\n}\n`, "@")).toContain("click");
  });

  test("the events are labelled as events", () => {
    const click = completeAt(inLayout("button @|"), undefined, "@").find((item) => item.label === "click");
    expect(click?.labelDetails?.description).toBe("event");
  });

  test("a partly typed name offers the events it starts", () => {
    expect(labels(inLayout('button "Go" @key|'))).toEqual(["keydown", "keyup", "keypress"]);
  });

  test.each([
    ['button "Go" @cl|', 'button "Go" @click'],
    ['button "Go" @cl|=save', 'button "Go" @click=save'],
    ['button "Go" @cl|ick=save', 'button "Go" @click=save'],
    ['button "Go" @cl|={ x = 1 }', 'button "Go" @click={ x = 1 }'],
    ['button "Go"\n    @cl|=save', 'button "Go"\n    @click=save'],
  ])("accepting in %s replaces the whole name", (body, expected) => {
    const source = inLayout(body);
    const [item, ...others] = completeAt(source, undefined);
    expect(others).toEqual([]);
    expect(accept(source, item!).text).toBe(inLayout(expected));
  });

  test.each([
    "@|",
    "row { @| }",
    'button "Go"; @|',
    'button "mail @|"',
    'button "Go" @click=@|',
    'button "Go" @click= @|',
    'button "Go" @click={ @| }',
    'button "Go" -- @|',
    "input #value={ @|}",
  ])("%s offers no event", (body) => {
    expect(labels(inLayout(body), "@")).not.toContain("click");
  });
});

describe("prop completion after `#` on an element (I-580)", () => {
  test.each([
    'button "Go"\n    #|',
    "button\n    .wide\n    #|",
    'button "Go" #|={flag}',
    'button "Go" @click={ x = 1 } #|',
  ])("%s offers its props", (body) => {
    expect(labels(inLayout(body), "#")).toEqual(expect.arrayContaining(["clear", "child_gap", "disabled"]));
  });

  test("accepting on a line that continues an element replaces the whole name", () => {
    const source = inLayout("dropdown\n    #val|ue={size}");
    const item = completeAt(source, undefined).find((found) => found.label === "value");
    expect(accept(source, item!).text).toBe(inLayout("dropdown\n    #value={size}"));
  });

  test.each(["#|", "row { #| }", 'button "Go" -- #|', 'button "Go"; #|', "input #value={ #|}"])(
    "%s offers no prop",
    (body) => {
      expect(labels(inLayout(body), "#")).not.toContain("child_gap");
    },
  );

  test("a line that continues a stream's template offers the template's own props", () => {
    const found = labels(inLayout("stream {\n    template.bubble\n      #|\n  }"), "#");
    expect(found).toEqual(expect.arrayContaining(["clear", "add", "from"]));
    expect(found).not.toContain("advance");
  });

  test("a line that continues a stream offers the stream's props", () => {
    expect(labels(inLayout("stream\n    #|"), "#")).toContain("advance");
  });

  test.each([
    "template.bubble #from=|",
    "template.bubble\n      #from=|",
    "template\n      .bubble\n      #from=|",
    "template\n      .bubble #add=after #from=|",
    "template\n      #from=|\n      .bubble",
  ])("a `#from` in %s offers the layout's names without the template's own", (template) => {
    const found = completeAt(inReplyStream(template), replyProgram).map((item) => item.label);
    expect(found).toContain("reply");
    expect(found).not.toContain("bubble");
  });
});
