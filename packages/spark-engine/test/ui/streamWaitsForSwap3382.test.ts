import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness } from "./harness/uiTestHarness";
import { coordinator, press, tick } from "./harness/reactiveDrivers";

const source = (props: string, outgoing: string, lines: string) => `define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

layout phone {
  handset {
    stream.thread #advance=auto #pause=0.2s ${props} {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send ${outgoing} { text }
    }
    compose {
      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }
    }
  }
}

define style.phone {
  (>> draft) {
    (@hide) { opacity = 0 }
  }
  (>> bubble) {
    transition_property = "opacity, translate, layout"
    transition_duration = "0.38s"
    (@initial) { opacity = 0, translate = "0 12px" }
    (@hide) { opacity = 0, transition_duration = "0.22s" }
  }
}

scene start
  [[open phone]]
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const LINES = `
MIA [receive]: one
MIA [receive]: two
SAM [send]: reply >
MIA [receive]: three >
`;

type Harness = ReturnType<typeof createHarness>;

const lineText = (beat: Instructions | undefined): string =>
  (beat?.text?.["dialogue"] ?? []).map((event) => event.text).join("");

const shown = (h: Harness): string => lineText(coordinator(h)?._instructions);

const wire = (messages: any[]): any[] =>
  messages.flatMap((message) =>
    message?.method === "ui/batch" ? wire(message.params.messages) : [message],
  );

const batches = (h: Harness): any[] => h.messages.filter((m) => (m?.method === "ui/batch" && m?.params?.beat !== undefined));

const hidesIn = (batch: any): string[] =>
  wire(batch.params.messages)
    .filter((m) => m?.method === "ui/presence")
    .flatMap((m) => m.params.effects.filter((e: any) => e.presence === "hide").map((e: any) => e.element as string));

async function atSend(script: string) {
  const h = createHarness(script, 0, {
    autoOpenAll: false,
    holdPresence: true,
    holdLayout: true,
    beforeConnect(game) {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.start();
  for (let i = 0; i < 200 && !(shown(h) === "reply" && coordinator(h)._finishedExecution); i += 1) {
    h.releasePresence();
    h.releaseLayout();
    await tick(h, 100, 20);
  }
  expect(shown(h)).toBe("reply");
  for (let i = 0; i < 5; i += 1) {
    h.releasePresence();
    h.releaseLayout();
    await tick(h, 0, 20);
  }
  h.reset();
  await press(h, 20);
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0, 20);
  }
  return h;
}

describe("the beat whose leave ends in a swap tells the player to wait for the swap (I-3382)", () => {
  test("at a send in a `#replace=run #swap=wait` stream, the click's beat carries the leaving entries' @hide and `waitsForSwap`, and the swap that follows does not", async () => {
    const h = await atSend(source("#replace=run #swap=wait", "#add=after #from=draft", LINES));
    const sentBatches = batches(h);
    const waiting = sentBatches.filter((m) => m.params.waitsForSwap === true);
    expect(waiting).toHaveLength(1);
    const swapAt = sentBatches.findIndex((m) => m.params.swap === true);
    expect(swapAt).toBeGreaterThan(sentBatches.indexOf(waiting[0]));
    expect(sentBatches[swapAt].params.waitsForSwap).toBeUndefined();
    const entries = hidesIn(waiting[0]).filter((id) => id.includes("stream_thread"));
    expect(entries.length).toBeGreaterThan(0);
    expect([...sentBatches[swapAt].params.after].sort()).toEqual([...entries].sort());
  });

  test.each(["", "#replace=run"])("with `%s` a send sends no swap and no beat waits for one", async (props) => {
    const h = await atSend(source(props, "#add=after #from=draft", LINES));
    expect(batches(h).some((m) => m.params.swap === true)).toBe(false);
    expect(batches(h).some((m) => m.params.waitsForSwap === true)).toBe(false);
  });
});
