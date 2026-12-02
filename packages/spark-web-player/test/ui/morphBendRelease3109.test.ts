import { afterEach, expect, test, vi } from "vitest";
import type { Clock } from "../../../spark-engine/src/game/core/classes/Clock";
import { Coordinator } from "../../../spark-engine/src/game/core/classes/Coordinator";
import { createMorphHost, inlineMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { MorphPlayback, type MorphLayer } from "../../src/app/morph/MorphPlayback";
import { drawPosesOnCanvases, layOutPictures } from "./canvasPoses";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 120" width="100" height="120">
<g data-name="shape.dialogue default"><path data-name="rim" d="M10,40 C30,40 70,40 90,40 C70,45 30,45 10,40Z" fill="#a33"/></g>
<g data-name="shape.action"><path data-name="rim" d="M10,100 C30,100 70,100 90,100 C70,105 30,105 10,100Z" fill="#a33"/></g>
</svg>`;

const FILES = [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX }];

const SOURCE = `define HERO as character with
  name = "HERO"
end

define ui as config with
  layouts_initial = { "textbox" }
end

screen textbox {
  textbox {
    box { image }
    textbox_content {
      slot
    }
  }
}

style box {
  image = ui_box
  @showing(action) { image = ui_box:shape.action }
}

morph bend {
  method = match
  timing {
    trigger = change
    duration = 0.08
    easing = linear
  }
}

scene start
  HERO:
    Hello.
  The door opens.
end
`;

const FRAME = 1 / 60;

type Message = { method?: string; params?: { messages?: Message[]; target?: string; bends?: boolean; held?: boolean; instructions?: unknown[] } };

const flatten = (messages: Message[]): Message[] =>
  messages.flatMap((message) => (Array.isArray(message.params?.messages) ? flatten(message.params.messages) : [message]));

let unlayOut: (() => void) | undefined;

afterEach(() => {
  unlayOut?.();
  unlayOut = undefined;
  vi.restoreAllMocks();
});

test("a text-box bend held under a fully transparent ancestor releases its line only after the bend plays once visible (#3109)", async () => {
  const sent: Message[] = [];
  const h = createDOMHarness(SOURCE, 0, { files: FILES, autoOpenAll: false, reactive: true, afterEachMessage: (message) => sent.push(message) });
  const playback = MorphPlayback.for(h.overlay);
  unlayOut = layOutPictures(h.overlay.ownerDocument);
  playback.configure({
    host: createMorphHost({
      service: new MorphBakeService(),
      channel: () => h.game.program.morphs,
      readSource: inlineMorphSource(() => h.game.program.context),
    }),
    seed: "test",
  });
  playback.attachClock(h);
  const poses = drawPosesOnCanvases(playback, { files: FILES });
  await h.ready;
  const view = h.overlay.ownerDocument.defaultView!;
  const computed = view.getComputedStyle.bind(view);
  vi.spyOn(view, "getComputedStyle").mockImplementation((el, pseudo) =>
    new Proxy(computed(el, pseudo), {
      get(target, key, receiver) {
        if (key === "getPropertyValue") {
          return (name: string) =>
            name === "--image"
              ? el.matches(".box")
                ? el.closest('[data-showing~="action"]')
                  ? '"ui_box:shape.action"'
                  : '"ui_box"'
                : ""
              : target.getPropertyValue(name);
        }
        return Reflect.get(target, key, receiver);
      },
    }),
  );
  Object.assign(h.game.context.system, { composeBeats: true, previewing: undefined });
  h.jumpTo("start");
  const pump = async (line: { onUpdate(clock: Clock): void }, steps: number, frames = false) => {
    for (let i = 0; i < steps; i += 1) {
      line.onUpdate({ deltaMS: 50 } as Clock);
      if (frames) playback.advance(FRAME);
      await flushMicrotasks(40);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  await pump(new Coordinator(h.game, h.nextBeat()!), 20);
  (h.ui as unknown as { readStyleImages(): void }).readStyleImages();
  await flushMicrotasks(40);
  const box = h.overlay.querySelector<HTMLElement>(".box")!;
  const instance = () => box.querySelector(".image > .instance") as (HTMLElement & { __sdMorph?: MorphLayer }) | null;
  await vi.waitFor(() => expect(instance()).toBeTruthy(), { timeout: 10_000 });
  const first = instance();
  box.style.setProperty("opacity", "0", "important");
  sent.length = 0;
  const line = new Coordinator(h.game, h.nextBeat()!);
  const shadow = () => instance()?.querySelector(":scope > span.morph")?.shadowRoot ?? null;
  const released = () =>
    flatten(sent).some(({ method, params }) => method === "ui/write-text" && params?.target === "action" && !!params.instructions?.length && !params.held);
  const top = () => {
    const shown = Array.from(poses.shownDoc(shadow()).querySelectorAll("path")).find(
      (path) => !/display:\s*none/.test(path.closest("[style*='display']")?.getAttribute("style") ?? ""),
    );
    return Number(shown?.getAttribute("d")?.match(/-?\d+(?:\.\d+)?/g)?.[1]);
  };
  await pump(line, 20);
  await vi.waitFor(
    () => {
      expect(instance()).not.toBe(first);
      expect(poses.shownText(shadow())).toContain("data-morph");
      expect(instance()?.__sdMorph?.drawn).toBe(true);
    },
    { timeout: 15_000 },
  );
  await pump(line, 12, true);
  expect([top(), released()]).toEqual([40, false]);
  box.style.removeProperty("opacity");
  await pump(line, 3, true);
  expect(released()).toBe(false);
  await pump(line, 9, true);
  expect([top(), released()]).toEqual([100, true]);
});
