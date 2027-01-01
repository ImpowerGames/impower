import { describe, expect, test } from "vitest";
import { coordinator, press, tick } from "./harness/reactiveDrivers";
import { createHarness } from "./harness/uiTestHarness";

const FROM = "data-stream-from";

const ORIGIN = "data-stream-origin";

const FADES = `transition = "layout 0.4s linear, opacity 0.2s linear"
  (@initial) { opacity = 0 }`;

const source = (bubble: string) => `define character.SAM {
  name = "SAM"
}

layout phone {
  stream.thread #advance=auto {
    template.bubble.reply #kind=dialogue #variant=out #add=after { text }
    template.bubble #kind=dialogue #variant=in #from=draft { text }
  }
  content.draft #kind=dialogue #variant=out #clear { text }
}

define style.phone {
  (>> bubble) {
    ${bubble}
  }
}

scene start
  [[open phone]]
  SAM [out]: reply >
  SAM [in]: answer >
end
`;

const shown = (h: any): string => (coordinator(h)?._instructions?.text?.["dialogue"] ?? []).map((event: any) => event.text).join("");

const settle = async (h: any, times: number) => {
  for (let i = 0; i < times; i += 1) {
    h.releasePresence();
    h.releaseLayout();
    await tick(h, 100, 20);
  }
};

const within = (batch: any): any[] => batch.params.messages.flatMap((message: any) => (message.method === "ui/batch" ? within(message) : [message]));

const attributes = (batch: any, name: string): unknown[] =>
  within(batch).flatMap(({ params }) => (params?.attributes && name in params.attributes ? [params.attributes[name]] : []));

describe("an entry with `#from` that comes in after a reply (I-4488)", () => {
  test.each([
    ["that slides", 'transition = "layout 0.4s linear"', false],
    ["that slides and fades in", FADES, true],
  ])("%s goes out whole with its line's number, and its marks are cleared by a change that follows that line", async (_name, bubble, fades) => {
    const h = createHarness(source(bubble), 0, {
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
    for (let i = 0; i < 100 && !(shown(h) === "reply" && coordinator(h)._finishedExecution); i += 1) {
      await settle(h, 1);
    }
    expect(shown(h)).toBe("reply");
    await settle(h, 5);
    h.reset();
    await press(h, 20);
    await settle(h, 20);
    expect(shown(h)).toBe("answer");

    const sent = h.messages.filter((message: any) => message.method.startsWith("ui/"));
    const enters = sent.findIndex((message: any) => message.method === "ui/batch" && attributes(message, FROM).some((mark) => mark !== null));
    const cleared = sent.findIndex((message: any) => message.method === "ui/batch" && attributes(message, FROM).includes(null));
    const group: any = sent[enters];
    expect(group.params.beat).toBeGreaterThan(0);
    expect(group.params.time).toBeGreaterThan(0);
    const methods = within(group).map(({ method }) => method);
    expect(methods).toContain("ui/layout");
    expect(methods.includes("ui/presence")).toBe(fades);
    expect(cleared).toBe(enters + 1);
    const clear: any = sent[cleared];
    expect([clear.params.beat, clear.params.follows]).toEqual([undefined, group.params.beat]);
    expect(attributes(clear, ORIGIN)).toEqual(fades ? [null] : []);
    h.game.destroy();
  }, 60_000);
});
