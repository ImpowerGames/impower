import { expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { FakeTransition } from "./transitionFakes.fixture";

const SOURCE = `define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

layout phone {
  stream.thread #advance=auto #pause=0.2s #replace=run #swap=wait {
    template.bubble.incoming #kind=dialogue #variant=receive { text }
    template.bubble.outgoing #kind=dialogue #variant=send #add=after { text }
  }
}

define style.phone {
  (>> bubble) {
    (@hide) { opacity = 0, transition_duration = "0.22s" }
  }
}

scene start
  [[open phone]]
  MIA [receive]: one
  MIA [receive]: two
  SAM [send]: reply >
  MIA [receive]: three >
end
`;

type H = ReturnType<typeof createDOMHarness>;

const PRESENCE = "data-presence";

async function tick(h: H, rounds = 12) {
  for (let i = 0; i < rounds; i++) {
    await flushMicrotasks(15);
    (h.game as any)._coordinator?.onUpdate({ deltaMS: 1000 });
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

const shown = (h: H): string =>
  ((h.game as any)._coordinator?._instructions?.text?.dialogue ?? []).map((event: any) => event.text).join("");

const bubbles = (h: H): string[] =>
  Array.from(h.overlay.querySelectorAll<HTMLElement>(".bubble"))
    .filter((el) => h.overlay.ownerDocument.defaultView!.getComputedStyle(el).visibility !== "hidden")
    .map((el) => el.textContent ?? "");

const held = (h: H) => (h.overlay as any).__sdBatch as { params: { swap?: boolean; after?: string[] }; leaving?: boolean } | undefined;

async function atSend() {
  const h = createDOMHarness(SOURCE, 0, { compose: true, autoOpenAll: false });
  await h.ready;
  h.game.module.ui.sweepReconcile();
  await flushMicrotasks(30);
  const win = h.overlay.ownerDocument.defaultView as any;
  const hides = new Map<Element, FakeTransition>();
  win.Element.prototype.getAnimations = function (this: Element) {
    if (this.getAttribute(PRESENCE) !== "hide") {
      return [];
    }
    if (!hides.has(this)) {
      hides.set(this, new FakeTransition(this, "opacity", 220));
    }
    const hide = hides.get(this)!;
    return hide.playState === "finished" ? [] : [hide];
  };
  let frameMS = 0;
  win.requestAnimationFrame = (callback: (time: number) => void) =>
    setTimeout(() => {
      win.document.timeline.currentTime += frameMS;
      callback(win.document.timeline.currentTime);
    }, 1);
  win.document.timeline.currentTime = 0;
  h.game.context.system.previewing = undefined;
  h.game.start();
  for (let i = 0; i < 20 && shown(h) !== "reply"; i++) {
    await tick(h, 2);
    if (shown(h) !== "reply") {
      h.game.clickedToContinue();
    }
  }
  await tick(h);
  expect(shown(h)).toBe("reply");
  expect(bubbles(h)).toEqual(["one", "two"]);
  return {
    h,
    finishHides: () => {
      frameMS = 16;
      for (const hide of hides.values()) {
        hide.finish();
      }
    },
  };
}

async function send(h: H) {
  h.game.clickedToContinue();
  await tick(h);
}

test("a send in a `#replace=run #swap=wait` stream holds the swap in the player until the old bubbles' @hide ends, then shows the next page", async () => {
  const { h, finishHides } = await atSend();
  await send(h);
  expect(shown(h)).toBe("three");
  expect(held(h)?.params.swap).toBe(true);
  expect(held(h)?.leaving).toBe(true);
  expect(bubbles(h)).toEqual(["one", "two"]);
  finishHides();
  await tick(h);
  expect(held(h)).toBeUndefined();
  expect(bubbles(h)).toEqual(["reply", "three"]);
});

test("a swap that names a hide which never starts lands once the beat draw timeout passes", async () => {
  const { h, finishHides } = await atSend();
  const win = h.overlay.ownerDocument.defaultView as any;
  const receive = h.ui.onReceiveNotification.bind(h.ui);
  const thread = h.overlay.querySelector(".thread") as HTMLElement;
  h.ui.onReceiveNotification = (message: any) => {
    if ((message?.method === "ui/batch" && message?.params?.beat !== undefined) && message.params?.swap) {
      message.params.after = [...(message.params.after ?? []), (thread as any).__sdId ?? thread.id];
    }
    return receive(message);
  };
  await send(h);
  expect(held(h)?.params.swap).toBe(true);
  finishHides();
  await tick(h);
  expect(held(h)?.params.swap).toBe(true);
  expect(bubbles(h)).toEqual(["one", "two"]);
  win.document.timeline.currentTime = 9000;
  await tick(h);
  expect(held(h)).toBeUndefined();
  expect(bubbles(h)).toEqual(["reply", "three"]);
});

test("a step back while the swap is held lands it at once and restores the previous page, without waiting for the fade", async () => {
  const { h } = await atSend();
  await send(h);
  expect(held(h)?.params.swap).toBe(true);
  const back = await Promise.race([
    h.game.rollBack("beat"),
    new Promise<"stalled">((resolve) => setTimeout(() => resolve("stalled"), 2000)),
  ]);
  expect(back).not.toBe("stalled");
  expect((back as { moved: boolean }).moved).toBe(true);
  await tick(h);
  expect(held(h)).toBeUndefined();
  expect(shown(h)).toBe("reply");
  expect(bubbles(h)).toEqual(["one", "two"]);
});
