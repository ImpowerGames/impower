import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { advanceTo, animations, useTimedAnimations } from "./timedAnimation";

const PHASED_SCRIPT = `define typewriter.action {
  letter_pause = 0.05
}

define typewriter.location {
  letter_pause = 0.02
}

layout hud {
  location { text }
}

scene start
  [[open hud]]
  (write location Initial)
  Before erase.
  Hello (erase location) world.
  Hello (write location First) middle (write location Second) end.
end
`;

const HIDDEN_WRITE_THEN_ERASE_SCRIPT = `define typewriter.action {
  letter_pause = 0.05
}

define typewriter.location {
  letter_pause = 0.02
}

layout hud {
  location { text }
}

scene start
  [[open hud]]
  Hello (write location Temp) middle (erase location) end.
end
`;

const ZERO_PAUSE_SCRIPT = `define typewriter.action {
  letter_pause = 0
}

define typewriter.location {
  letter_pause = 0
}

layout hud {
  location { text }
}

scene start
  [[open hud]]
  Hello (write location First) middle (write location Second) end.
  Hello (write location Temp) middle (erase location) end.
end
`;

function locationEl(overlay: HTMLElement): HTMLElement {
  const el = overlay.querySelector(".location") as HTMLElement | null;
  expect(el).not.toBeNull();
  return el!;
}

function locationTextEl(overlay: HTMLElement): HTMLElement {
  const el = overlay.querySelector(".location .text") as HTMLElement | null;
  expect(el).not.toBeNull();
  return el!;
}

async function nextTextBeat(h: ReturnType<typeof createDOMHarness>) {
  for (let guard = 0; guard < 20; guard += 1) {
    const beat = h.nextBeat();
    if (!beat) return undefined;
    if (beat.layout) {
      await h.game.module.ui.applyLayoutInstructions(
        Object.values(beat.layout).flat(),
        true,
      );
      await flushMicrotasks(20);
    }
    if (beat.text || beat.writes) {
      return beat;
    }
  }
  return undefined;
}

describe("web player phased (write)/(erase) DOM animations", () => {
  test("mid-line erase preserves prior text until trigger time, removes it on settle, and clears immediately on instant finish", async () => {
    const h = createDOMHarness(PHASED_SCRIPT, 0, { autoOpenAll: false });
    const restore = useTimedAnimations(h);
    try {
      await h.ready;
      h.jumpTo("start");
      const firstBeat = (await nextTextBeat(h))!;
      await h.display(firstBeat, true);
      await flushMicrotasks(40);
      expect(locationTextEl(h.overlay).textContent).toBe("Initial");

      const eraseBeat = (await nextTextBeat(h))!;
      animations.length = 0;
      void h.display(eraseBeat, false);
      await flushMicrotasks(40);

      const priorWrapper = locationTextEl(h.overlay).querySelector(
        ".textphase",
      ) as HTMLElement | null;
      expect(priorWrapper).not.toBeNull();
      expect(priorWrapper!.textContent).toBe("Initial");
      expect(priorWrapper!.style.display).toBe("contents");
      const hideAnim = animations.find((a) => a.effect.target === priorWrapper);
      expect(hideAnim).toBeDefined();
      const hideDelay = Number(hideAnim!.effect.getTiming().delay ?? 0);
      expect(hideDelay).toBeGreaterThan(0);

      await advanceTo(hideDelay / 2);
      expect(priorWrapper!.isConnected).toBe(true);
      expect(hideAnim!.effect.getComputedTiming().progress).toBeNull();

      await advanceTo(hideDelay + 50);
      expect(priorWrapper!.isConnected).toBe(false);
      expect(locationTextEl(h.overlay).textContent).toBe("");
    } finally {
      restore();
      h.dispose();
    }

    const instantHarness = createDOMHarness(PHASED_SCRIPT, 0, { autoOpenAll: false });
    const restoreInstant = useTimedAnimations(instantHarness);
    try {
      await instantHarness.ready;
      instantHarness.jumpTo("start");
      await instantHarness.display((await nextTextBeat(instantHarness))!, true);
      await flushMicrotasks(40);
      expect(locationTextEl(instantHarness.overlay).textContent).toBe("Initial");

      const eraseBeat = (await nextTextBeat(instantHarness))!;
      void instantHarness.display(eraseBeat, false);
      await flushMicrotasks(40);
      expect(locationTextEl(instantHarness.overlay).textContent).toBe("Initial");

      await instantHarness.display(eraseBeat, true);
      await flushMicrotasks(40);
      expect(locationTextEl(instantHarness.overlay).textContent).toBe("");
      expect(
        locationTextEl(instantHarness.overlay).querySelectorAll(".textphase"),
      ).toHaveLength(0);
    } finally {
      restoreInstant();
      instantHarness.dispose();
    }
  });

  test("multi-phase mid-line writes reveal First in its window, swap to Second, remove superseded wrapper on settle, and skip to Second on instant finish", async () => {
    const h = createDOMHarness(PHASED_SCRIPT, 0, { autoOpenAll: false });
    const restore = useTimedAnimations(h);
    try {
      await h.ready;
      h.jumpTo("start");
      await h.display((await nextTextBeat(h))!, true);
      await h.display((await nextTextBeat(h))!, true);
      await flushMicrotasks(40);

      const multiBeat = (await nextTextBeat(h))!;
      animations.length = 0;
      void h.display(multiBeat, false);
      await flushMicrotasks(40);

      const wrappers = Array.from(
        locationTextEl(h.overlay).querySelectorAll(".textphase"),
      ) as HTMLElement[];
      expect(wrappers).toHaveLength(2);
      const [firstWrapper, secondWrapper] = wrappers;
      expect(firstWrapper!.textContent).toBe("First");
      expect(secondWrapper!.textContent).toBe("Second");
      expect(firstWrapper!.style.display).toBe("none");
      expect(secondWrapper!.style.display).toBe("none");

      const firstAnim = animations.find((a) => a.effect.target === firstWrapper);
      const secondAnim = animations.find((a) => a.effect.target === secondWrapper);
      expect(firstAnim).toBeDefined();
      expect(secondAnim).toBeDefined();
      const t1 = Number(firstAnim!.effect.getTiming().delay ?? 0);
      const dur1 = Number(firstAnim!.effect.getTiming().duration ?? 0);
      const t2 = Number(secondAnim!.effect.getTiming().delay ?? 0);
      expect(t1).toBeGreaterThan(0);
      expect(dur1).toBeGreaterThan(0);
      expect(t2).toBeCloseTo(t1 + dur1, 2);

      await advanceTo(t1 + dur1 / 2);
      const p1Mid = firstAnim!.effect.getComputedTiming().progress;
      expect(p1Mid).not.toBeNull();
      expect(p1Mid!).toBeGreaterThan(0);
      expect(p1Mid!).toBeLessThan(1);
      expect(secondAnim!.effect.getComputedTiming().progress).toBeNull();
      expect(firstWrapper!.isConnected).toBe(true);

      await advanceTo(t2 + 200);
      expect(firstWrapper!.isConnected).toBe(false);
      expect(secondWrapper!.isConnected).toBe(true);
      expect(secondWrapper!.style.display).toBe("contents");
      expect(locationTextEl(h.overlay).textContent).toBe("Second");

      await h.display(multiBeat, true);
      await flushMicrotasks(40);
      expect(locationTextEl(h.overlay).textContent).toBe("Second");
      expect(
        locationTextEl(h.overlay).querySelectorAll(".textphase"),
      ).toHaveLength(0);
    } finally {
      restore();
      h.dispose();
    }
  });

  test("timed write-then-erase unhides a newly opened hidden slot during Temp, removes Temp on settle, and hides cleanly on instant finish", async () => {
    const h = createDOMHarness(HIDDEN_WRITE_THEN_ERASE_SCRIPT, 0, { autoOpenAll: false });
    const restore = useTimedAnimations(h);
    try {
      await h.ready;
      h.jumpTo("start");
      const beat = (await nextTextBeat(h))!;
      expect(locationEl(h.overlay).style.display).toBe("none");
      animations.length = 0;
      void h.display(beat, false);
      await flushMicrotasks(40);

      expect(locationEl(h.overlay).style.display).not.toBe("none");
      const tempWrapper = locationTextEl(h.overlay).querySelector(
        ".textphase",
      ) as HTMLElement | null;
      expect(tempWrapper).not.toBeNull();
      expect(tempWrapper!.textContent).toBe("Temp");
      const windowAnim = animations.find((a) => a.effect.target === tempWrapper);
      expect(windowAnim).toBeDefined();
      const showAt = Number(windowAnim!.effect.getTiming().delay ?? 0);
      const span = Number(windowAnim!.effect.getTiming().duration ?? 0);
      expect(showAt).toBeGreaterThan(0);
      expect(span).toBeGreaterThan(0);

      await advanceTo(showAt + span / 2);
      const midProgress = windowAnim!.effect.getComputedTiming().progress;
      expect(midProgress).not.toBeNull();
      expect(midProgress!).toBeGreaterThan(0);
      expect(midProgress!).toBeLessThan(1);
      expect(tempWrapper!.isConnected).toBe(true);

      await advanceTo(showAt + span + 200);
      expect(tempWrapper!.isConnected).toBe(false);
      expect(locationTextEl(h.overlay).textContent).toBe("");
      expect(locationEl(h.overlay).style.display).toBe("none");

      await h.display(beat, true);
      await flushMicrotasks(40);
      expect(locationEl(h.overlay).style.display).toBe("none");
      expect(locationTextEl(h.overlay).textContent).toBe("");
    } finally {
      restore();
      h.dispose();
    }
  });

  test("skips superseded zero-duration phases when showAt equals hideAt without scheduling a flash window", async () => {
    const h = createDOMHarness(ZERO_PAUSE_SCRIPT, 0, { autoOpenAll: false });
    const restore = useTimedAnimations(h);
    try {
      await h.ready;
      h.jumpTo("start");
      const multiBeat = (await nextTextBeat(h))!;
      animations.length = 0;
      void h.display(multiBeat, false);
      await flushMicrotasks(40);

      expect(locationTextEl(h.overlay).textContent).toBe("Second");
      const phaseWrappers = locationTextEl(h.overlay).querySelectorAll(".textphase");
      expect(phaseWrappers).toHaveLength(1);
      expect(phaseWrappers[0]!.textContent).toBe("Second");
      expect(
        animations.some((a) => {
          const frames = a.effect.getKeyframes() as { display?: string }[];
          return frames[0]?.display === "contents" && frames[1]?.display === "none";
        }),
      ).toBe(false);

      const eraseBeat = (await nextTextBeat(h))!;
      animations.length = 0;
      void h.display(eraseBeat, false);
      await flushMicrotasks(40);
      expect(locationTextEl(h.overlay).textContent).toBe("");
      expect(
        locationTextEl(h.overlay).querySelectorAll(".textphase"),
      ).toHaveLength(0);
    } finally {
      restore();
      h.dispose();
    }
  });
});
