import { expect, test } from "vitest";
import { EventMessage } from "../../../spark-engine/src/game/core/classes/messages/EventMessage";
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
  (>> incoming) {
    (@initial) { opacity = 0 }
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

const visible = (h: H, el: Element): boolean => {
  const view = h.overlay.ownerDocument.defaultView!;
  return view.getComputedStyle(el).visibility !== "hidden" && view.getComputedStyle(el).position !== "absolute";
};

const bubbles = (h: H): string[] =>
  Array.from(h.overlay.querySelectorAll<HTMLElement>(".bubble"))
    .filter((el) => visible(h, el))
    .map((el) => el.textContent ?? "");

async function atSend(source = SOURCE, before: string[] = ["one", "two"]) {
  const h = createDOMHarness(source, 0, { compose: true, autoOpenAll: false });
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
  expect(bubbles(h)).toEqual(before);
  const leaving = Array.from(h.overlay.querySelectorAll<HTMLElement>(".bubble"));
  const order: string[] = [];
  const observer = new win.MutationObserver((records: MutationRecord[]) => {
    for (const record of records) {
      if (record.type === "attributes" && leaving.includes(record.target as HTMLElement) && (record.target as Element).getAttribute(PRESENCE) === "hide") {
        order.push("hide");
      }
      for (const node of Array.from(record.addedNodes)) {
        if ((node as Element).classList?.contains("bubble") && (node as Element).textContent) {
          order.push(`made ${(node as Element).textContent}`);
        }
      }
    }
  });
  return {
    h,
    leaving,
    order,
    watch: () => observer.observe(h.overlay, { subtree: true, childList: true, attributes: true, attributeFilter: [PRESENCE] }),
    finishHides: () => {
      frameMS = 16;
      for (const hide of hides.values()) {
        hide.finish();
      }
    },
  };
}

test("a send writes the next page hidden before the leaving bubbles start their @hide, then reveals it in place when the @hide ends", async () => {
  const { h, leaving, order, watch, finishHides } = await atSend();
  const view = h.overlay.ownerDocument.defaultView!;
  const inline = new Map<HTMLElement, string | null>();
  watch();
  h.game.clickedToContinue();
  await tick(h);
  expect(shown(h)).toBe("three");
  expect(leaving.every((el) => el.getAttribute(PRESENCE) === "hide")).toBe(true);
  const staged = Array.from(h.overlay.querySelectorAll<HTMLElement>(".bubble")).filter((el) => !leaving.includes(el));
  expect(staged.map((el) => el.textContent)).toEqual(["reply", "three"]);
  expect(staged.some((el) => visible(h, el))).toBe(false);
  expect(bubbles(h)).toEqual(["one", "two"]);
  expect(order.indexOf("made reply")).toBeGreaterThanOrEqual(0);
  expect(order.indexOf("made reply")).toBeLessThan(order.indexOf("hide"));
  for (const el of staged) {
    inline.set(el, el.getAttribute("style"));
    for (const node of [el, ...Array.from(el.querySelectorAll("*"))]) {
      expect(view.getComputedStyle(node).animationPlayState).toBe("paused");
    }
  }
  finishHides();
  await tick(h);
  expect(leaving.some((el) => el.isConnected)).toBe(false);
  expect(bubbles(h)).toEqual(["reply", "three"]);
  const [reply, three] = staged;
  expect(reply!.getAttribute("style")).toBe(inline.get(reply!));
  expect(three!.style.visibility).toBe("");
  for (const el of staged) {
    expect(view.getComputedStyle(el).animationPlayState).not.toBe("paused");
  }
});

test("with `#carry=1` the carried bubble stays in place through the leave and the written page lands after it", async () => {
  const { h, leaving, finishHides } = await atSend(SOURCE.replace("#replace=run", "#replace=run #carry=1"));
  h.game.clickedToContinue();
  await tick(h);
  expect(shown(h)).toBe("three");
  expect(bubbles(h)).toEqual(["one", "two"]);
  const staged = Array.from(h.overlay.querySelectorAll<HTMLElement>(".bubble")).filter((el) => !leaving.includes(el));
  expect(staged.map((el) => el.textContent)).toEqual(["reply", "three"]);
  expect(staged.some((el) => visible(h, el))).toBe(false);
  finishHides();
  await tick(h);
  expect(bubbles(h)).toEqual(["two", "reply", "three"]);
  expect(leaving.find((el) => el.textContent === "two")?.isConnected).toBe(true);
});

test("a click during the leave reveals the staged page at once, before the @hide ends", async () => {
  const { h, leaving } = await atSend();
  h.game.clickedToContinue();
  await tick(h);
  expect(shown(h)).toBe("three");
  expect(bubbles(h)).toEqual(["one", "two"]);
  const staged = Array.from(h.overlay.querySelectorAll<HTMLElement>(".bubble")).filter((el) => !leaving.includes(el));
  expect(staged.map((el) => el.textContent)).toEqual(["reply", "three"]);
  (h.game as any)._coordinator.onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never));
  for (let i = 0; i < 40 && leaving.some((el) => el.isConnected); i++) {
    await tick(h, 2);
  }
  expect(leaving.some((el) => el.isConnected)).toBe(false);
  expect(bubbles(h)).toEqual(["reply", "three"]);
  expect(staged.every((el) => el.isConnected && visible(h, el))).toBe(true);
});

test("an animation a written bubble's @initial starts carries through its arrival when the page is revealed", async () => {
  const { h, leaving, finishHides } = await atSend();
  const win = h.overlay.ownerDocument.defaultView as any;
  const pops = new Map<Element, FakeTransition>();
  const carried: Element[] = [];
  const base = win.Element.prototype.getAnimations;
  win.Element.prototype.getAnimations = function (this: Element, options?: unknown) {
    const list = base.call(this, options);
    if (this.getAttribute(PRESENCE) !== "initial" || !this.classList.contains("bubble")) {
      return list;
    }
    if (!pops.has(this)) {
      const pop = new FakeTransition(this, "opacity", 2000) as any;
      delete pop.transitionProperty;
      pop.animationName = "pop";
      pop.currentTime = 50;
      pop.effect.getKeyframes = () => [
        { offset: 0, computedOffset: 0, opacity: "0" },
        { offset: 1, computedOffset: 1, opacity: "1" },
      ];
      pop.effect.getTiming = () => ({ duration: 2000, fill: "none" });
      pops.set(this, pop);
    }
    return [...list, pops.get(this)!];
  };
  const armed = new win.MutationObserver((records: MutationRecord[]) => {
    for (const record of records) {
      const el = record.target as HTMLElement;
      if (el.getAttribute(PRESENCE) === "initial" && !(el as any).animate) {
        (el as any).animate = () => {
          carried.push(el);
          return new FakeTransition(el, "opacity", 2000);
        };
      }
    }
  });
  armed.observe(h.overlay, { subtree: true, attributes: true, attributeFilter: [PRESENCE] });
  h.game.clickedToContinue();
  await tick(h);
  const staged = Array.from(h.overlay.querySelectorAll<HTMLElement>(".bubble")).filter((el) => !leaving.includes(el));
  const reply = staged.find((el) => el.textContent === "reply");
  expect(reply?.getAttribute(PRESENCE)).toBe("initial");
  finishHides();
  await tick(h);
  expect(bubbles(h)).toEqual(["reply"]);
  expect(carried).toContain(reply);
  expect(carried.every((el) => staged.includes(el as HTMLElement))).toBe(true);
});

test("a base animation the staging holds does not hold a written bubble's arrival once it is revealed", async () => {
  const { h, leaving, finishHides } = await atSend();
  const win = h.overlay.ownerDocument.defaultView as any;
  const glows = new Map<Element, any>();
  const base = win.Element.prototype.getAnimations;
  win.Element.prototype.getAnimations = function (this: Element, options?: unknown) {
    const list = base.call(this, options);
    if (!this.classList.contains("bubble") || leaving.includes(this as HTMLElement)) {
      return list;
    }
    if (!glows.has(this)) {
      const glow = new FakeTransition(this, "opacity", 100_000) as any;
      delete glow.transitionProperty;
      glow.animationName = "glow";
      const el = this;
      Object.defineProperty(glow, "playState", {
        get: () => (win.getComputedStyle(el).animationPlayState === "paused" ? "paused" : "running"),
        set: () => undefined,
      });
      glows.set(this, glow);
    }
    return [...list, glows.get(this)];
  };
  h.game.clickedToContinue();
  await tick(h);
  const reply = Array.from(h.overlay.querySelectorAll<HTMLElement>(".bubble")).find((el) => !leaving.includes(el) && el.textContent === "reply");
  expect(reply?.getAttribute(PRESENCE)).toBe("initial");
  expect(glows.get(reply!)?.playState).toBe("paused");
  finishHides();
  await tick(h);
  expect(bubbles(h)).toEqual(["reply", "three"]);
  expect(glows.get(reply!)?.playState).toBe("running");
  expect(reply!.hasAttribute(PRESENCE)).toBe(false);
});

test("an animation its own style pauses until @show still holds a written bubble's arrival while it runs", async () => {
  const { h, leaving, finishHides } = await atSend();
  const win = h.overlay.ownerDocument.defaultView as any;
  const pulses = new Map<Element, any>();
  const base = win.Element.prototype.getAnimations;
  win.Element.prototype.getAnimations = function (this: Element, options?: unknown) {
    const list = base.call(this, options);
    if (!this.classList.contains("bubble") || leaving.includes(this as HTMLElement)) {
      return list;
    }
    if (!pulses.has(this)) {
      const pulse = new FakeTransition(this, "opacity", 100_000) as any;
      delete pulse.transitionProperty;
      pulse.animationName = "pulse";
      const el = this;
      let done = false;
      Object.defineProperty(pulse, "playState", {
        get: () =>
          done
            ? "finished"
            : win.getComputedStyle(el).animationPlayState === "paused" || el.getAttribute(PRESENCE) !== "show"
              ? "paused"
              : "running",
        set: (state: string) => {
          done = state === "finished";
        },
      });
      pulses.set(this, pulse);
    }
    const pulse = pulses.get(this)!;
    return pulse.playState === "finished" ? list : [...list, pulse];
  };
  h.game.clickedToContinue();
  await tick(h);
  const reply = Array.from(h.overlay.querySelectorAll<HTMLElement>(".bubble")).find((el) => !leaving.includes(el) && el.textContent === "reply");
  expect(reply?.getAttribute(PRESENCE)).toBe("initial");
  finishHides();
  await tick(h);
  expect(bubbles(h)).toEqual(["reply"]);
  expect(reply!.getAttribute(PRESENCE)).toBe("show");
  pulses.get(reply!)!.finish();
  await tick(h);
  expect(bubbles(h)).toEqual(["reply", "three"]);
  expect(reply!.hasAttribute(PRESENCE)).toBe(false);
});

test("a base animation that @initial pauses does not hold a written bubble's arrival once @show lets it run", async () => {
  const { h, leaving, finishHides } = await atSend();
  const win = h.overlay.ownerDocument.defaultView as any;
  const shimmers = new Map<Element, any>();
  const base = win.Element.prototype.getAnimations;
  win.Element.prototype.getAnimations = function (this: Element, options?: unknown) {
    const list = base.call(this, options);
    if (!this.classList.contains("bubble") || leaving.includes(this as HTMLElement)) {
      return list;
    }
    if (!shimmers.has(this)) {
      const shimmer = new FakeTransition(this, "opacity", 100_000) as any;
      delete shimmer.transitionProperty;
      shimmer.animationName = "shimmer";
      const el = this;
      Object.defineProperty(shimmer, "playState", {
        get: () =>
          win.getComputedStyle(el).animationPlayState === "paused" || el.getAttribute(PRESENCE) === "initial" ? "paused" : "running",
        set: () => undefined,
      });
      shimmers.set(this, shimmer);
    }
    return [...list, shimmers.get(this)];
  };
  h.game.clickedToContinue();
  await tick(h);
  const reply = Array.from(h.overlay.querySelectorAll<HTMLElement>(".bubble")).find((el) => !leaving.includes(el) && el.textContent === "reply");
  expect(reply?.getAttribute(PRESENCE)).toBe("initial");
  finishHides();
  await tick(h);
  expect(bubbles(h)).toEqual(["reply", "three"]);
  expect(shimmers.get(reply!)?.playState).toBe("running");
  expect(reply!.hasAttribute(PRESENCE)).toBe(false);
});
