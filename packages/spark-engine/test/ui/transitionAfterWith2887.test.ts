import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { carriedText } from "@impower/sparkdown/test/display-transport/carriedText";

const LAYOUTS = `layout main {
  textbox { dialogue { text } }
}
layout menu { text "Menu" }
`;

const flatten = (messages: any[]): any[] =>
  messages.flatMap((message) =>
    (message.method === "ui/beat" || message.method === "ui/batch") && Array.isArray(message.params?.messages)
      ? flatten(message.params.messages)
      : [message],
  );

async function screenPlays(line: string, openFirst: boolean): Promise<string[]> {
  const h = createHarness(`${LAYOUTS}scene start\n  Hi.\nend\n`, 0, { reactive: true, autoOpenAll: false });
  await h.ready;
  h.jumpToFlow("start");
  const ui = h.game.module.ui;
  ui.setMotion(true);
  if (openFirst) {
    await ui.applyLayoutInstructions([{ control: "open", name: "menu" }], true);
  }
  const beat = h.game.module.interpreter.parse(carriedText(`[[${line}]] Hello`), "main", {} as any);
  h.reset();
  await ui.applyLayoutInstructions(beat.layout!["menu"]!, false);
  await flushMicrotasks(50);
  return flatten(h.messages)
    .filter((message) => message.method === "ui/animate")
    .flatMap((message) => message.params?.effects ?? [])
    .flatMap((effect: any) => effect.animations ?? [])
    .map((animation: any) => animation.$name);
}

describe("a screen line plays no transition named by a `with` (I-2887)", () => {
  test.each([
    ["open menu with screenfade", false, ["waitin", "waitout", "blackpulse"]],
    ["close menu with screenfade", true, ["waitin", "waitout", "blackpulse"]],
    ["open menu using fade with screenfade", false, ["waitin", "waitout", "blackpulse"]],
  ] as const)("`[[%s]]`", async (line, openFirst, absent) => {
    const played = await screenPlays(line, openFirst);
    for (const name of absent) {
      expect(played).not.toContain(name);
    }
  });

  test("`using` on the same line still plays its transition", async () => {
    expect(await screenPlays("open menu using fade with screenfade", false)).toContain("fadein");
  });
});
