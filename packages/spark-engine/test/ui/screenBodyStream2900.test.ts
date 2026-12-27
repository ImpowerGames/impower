import { describe, expect, test } from "vitest";
import type { StreamEntry } from "../../src/game/modules/ui/types/StreamState";
import { compileUI, createHarness, settle } from "./harness/uiTestHarness";
import { beatText } from "@impower/sparkdown/test/vmReads";

const story = (screen: string, layout: string) => `define character.BUNNY {
  name = "BUNNY"
}

screen inbox {
${screen}
  slot
}
layout phone in inbox { ${layout} }

scene start
  [[open phone]]
  BUNNY: hello
end
`;

const SCREEN_BODY = story("  stream { template.dialogue.bubble { text } }", "decoration");
const IN_LAYOUT = story("", "thread { stream { template.dialogue.bubble { text } } }");

async function play(source: string) {
  const h = createHarness(source, 0, { autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await settle(h);
  for (let i = 0; i < 12 && beatText(h.game.vm).trim() !== "hello"; i += 1) {
    h.game.clickedToContinue();
    await settle(h);
  }
  expect(beatText(h.game.vm).trim()).toBe("hello");
  const ui = h.game.module.ui as any;
  const said = (entry: StreamEntry) => (entry.text["dialogue"] ?? []).map((event) => event.text).join("");
  return {
    entries: () => (ui.streams.entries("phone") as StreamEntry[]).map(said),
    holds: () => ui.layoutHolds("phone", ["dialogue"]) as boolean,
    mounted: () =>
      [...ui._mountedLayouts.values()].map(({ name }) => name).filter((name: string) => !["main", "loading", "ending"].includes(name)),
    shown: (target: string) => (ui._state.text?.[target] ?? []).map((e: any) => e.text ?? "").join(""),
  };
}

const warnings = (source: string) =>
  Object.values((compileUI(source).program as any).diagnostics ?? {})
    .flat()
    .filter((d: any) => String(d.message?.value ?? d.message).includes("belongs in a layout")) as any[];

const messages = (source: string) => warnings(source).map((d) => String(d.message?.value ?? d.message));

const STREAM_WARNING =
  "A stream belongs in a layout. A screen's body is shared by its layouts, so a stream here shows no lines.";
const CAST_WARNING =
  "A cast belongs in a layout. A screen's body is shared by its layouts, so a cast here shows no pictures or names.";

describe("a stream written in a screen's body (#2900)", () => {
  test("a stream inside the layout makes an entry for the line, and no box opens beside it", async () => {
    const h = await play(IN_LAYOUT);
    expect(h.entries()).toEqual(["hello"]);
    expect(h.mounted()).toEqual(["phone"]);
  });

  test("a screen-body stream makes no entries and its layout does not hold the line, so the line shows in the dialogue box", async () => {
    const h = await play(SCREEN_BODY);
    expect(h.entries()).toEqual([]);
    expect(h.holds()).toBe(false);
    expect(h.mounted()).toEqual(["phone", "textbox", "dialogue"]);
    expect(h.shown("dialogue")).toBe("hello");
  });

  test("the editor reports that a stream belongs in a layout, at the stream's name", () => {
    const found = warnings(SCREEN_BODY);
    expect(messages(SCREEN_BODY)).toEqual([STREAM_WARNING]);
    const line = SCREEN_BODY.split("\n").findIndex((l) => l.includes("stream {"));
    expect(found[0].severity).toBe(2);
    expect(found[0].range.start).toEqual({ line, character: 2 });
    expect(found[0].range.end).toEqual({ line, character: 8 });
  });

  test.each([
    ["if", "  if true then\n    cast { template.portrait { image } }\n  end"],
    ["match", "  match 1 do\n    case 1\n      cast { template.portrait { image } }\n  end"],
    ["for", "  for item in { 1, 2 } do\n    cast { template.portrait { image } }\n  end"],
  ])("a cast in a screen's body inside %s is reported once, at the cast's name", (_kind, body) => {
    const source = story(body, "decoration");
    expect(messages(source)).toEqual([CAST_WARNING]);
    const [found] = warnings(source);
    const lines = source.split("\n");
    const line = lines.findIndex((l) => l.includes("cast {"));
    const character = lines[line]!.indexOf("cast");
    expect(found.severity).toBe(2);
    expect(found.range.start).toEqual({ line, character });
    expect(found.range.end).toEqual({ line, character: character + 4 });
  });

  test("a stream nested in a screen-body stream's template is reported only as the outer stream", () => {
    const source = story("  stream { template.dialogue.bubble { text } stream { template.action { text } } }", "decoration");
    expect(messages(source)).toEqual([STREAM_WARNING]);
  });

  test("a stream in a layout of the screen is not reported", () => {
    expect(warnings(IN_LAYOUT)).toEqual([]);
  });
});
