import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { advanceTo, animations, type TimedAnimation, useTimedAnimations } from "./timedAnimation";

const LAYOUT = `replace layout main {
  content #kind=action #clear {
    text
  }
}
`;

function effectAnimationsFor(letter: HTMLElement): TimedAnimation[] {
  return animations.filter((anim) => {
    const target = anim.effect?.target;
    return target instanceof HTMLElement && target !== letter && letter.contains(target);
  });
}

function textEffectSheet(h: { overlay: HTMLElement }): string {
  return (
    h.overlay.ownerDocument.getElementById("spark-texteffect-styles")
      ?.textContent ?? ""
  );
}

describe("one-time texteffect playback (#3245)", () => {
  test("on a typed line each letter's one-time effect starts at typed time + delay + position * stagger_delay, runs iterations times, and rests per fill", async () => {
    const source = `${LAYOUT}
define texteffect.bounce {
  keyframes {
    { scale = "0", opacity = 0 }
    { scale = "1.2", opacity = 1 }
    { scale = "1", opacity = 1 }
  }
  timing {
    duration = 0.2
    delay = 0.05
    iterations = 2
    fill = "forwards"
    stagger_delay = 0.04
  }
}

define texteffect.flash {
  keyframes {
    { color = "#ff0000" }
    { color = "#00ff00" }
  }
  timing {
    duration = 0.1
    iterations = 1
    fill = "none"
    stagger_delay = 0
  }
}

scene start
  <bounce>ab</bounce><flash>c</flash>
end
`;
    const h = createDOMHarness(source);
    const restore = useTimedAnimations(h);
    try {
      await h.ready;
      h.jumpTo("start");
      const beat = h.nextBeat()!;
      const textInstrs = (beat.text?.["action"] ?? []) as { text: string; after?: number }[];
      const afterA = textInstrs[0]!.after ?? 0;
      const afterB = textInstrs[1]!.after ?? 0;
      const afterC = textInstrs[2]!.after ?? 0;
      expect(afterB).toBeGreaterThan(afterA);

      void h.display(beat, false);
      await flushMicrotasks(40);

      const letters = Array.from(
        h.overlay.querySelectorAll(".content[data-kind=action] .text .textletter"),
      ) as HTMLElement[];
      expect(letters.map((el) => el.textContent)).toEqual(["a", "b", "c"]);

      const animA = effectAnimationsFor(letters[0]!)[0]!;
      const animB = effectAnimationsFor(letters[1]!)[0]!;
      const animC = effectAnimationsFor(letters[2]!)[0]!;
      expect(animA).toBeDefined();
      expect(animB).toBeDefined();
      expect(animC).toBeDefined();

      expect(animA.effect.getTiming().delay).toBeCloseTo((afterA + 0.05 + 0 * 0.04) * 1000, 3);
      expect(animB.effect.getTiming().delay).toBeCloseTo((afterB + 0.05 + 1 * 0.04) * 1000, 3);
      expect(animA.effect.getTiming().duration).toBe(200);
      expect(animA.effect.getTiming().iterations).toBe(2);
      expect(animA.effect.getTiming().fill).toBe("forwards");

      expect(animC.effect.getTiming().delay).toBeCloseTo(afterC * 1000, 3);
      expect(animC.effect.getTiming().duration).toBe(100);
      expect(animC.effect.getTiming().iterations).toBe(1);
      expect(animC.effect.getTiming().fill).toBe("none");

      const delayA = Number(animA.effect.getTiming().delay);
      const delayB = Number(animB.effect.getTiming().delay);
      const delayC = Number(animC.effect.getTiming().delay);

      await advanceTo(delayA + 250);
      expect(animA.playState).toBe("running");
      expect(animA.effect.getComputedTiming().progress).toBeCloseTo(0.25, 3);

      await advanceTo(Math.max(delayB + 400, delayC + 100) + 10);
      expect(animA.playState).toBe("finished");
      expect(animA.effect.getComputedTiming().progress).toBe(1);
      expect(animB.playState).toBe("finished");
      expect(animB.effect.getComputedTiming().progress).toBe(1);
      expect(animC.playState).toBe("finished");
      expect(animC.effect.getComputedTiming().progress).toBeNull();
    } finally {
      restore();
      h.dispose();
    }
  });

  test("on a <speed=0> line stagger_delay alone spaces one-time effects", async () => {
    const source = `${LAYOUT}
define texteffect.drop {
  keyframes {
    { translate = "0 -1em", opacity = 0 }
    { translate = "0 0", opacity = 1 }
  }
  timing {
    duration = 0.2
    iterations = 1
    fill = "both"
    stagger_delay = 0.05
  }
}

scene start
  <speed=0><drop>abc</drop>
end
`;
    const h = createDOMHarness(source);
    const restore = useTimedAnimations(h);
    try {
      await h.ready;
      h.jumpTo("start");
      const beat = h.nextBeat()!;
      void h.display(beat, false);
      await flushMicrotasks(40);

      const letters = Array.from(
        h.overlay.querySelectorAll(".content[data-kind=action] .text .textletter"),
      ) as HTMLElement[];
      expect(letters.map((el) => el.textContent)).toEqual(["a", "b", "c"]);
      const delays = letters.map(
        (letter) => effectAnimationsFor(letter)[0]?.effect.getTiming().delay,
      );
      expect(delays).toEqual([0, 50, 100]);
    } finally {
      restore();
      h.dispose();
    }
  });

  test("revealAtOnce leaves every one-time effect in its end state", async () => {
    const source = `${LAYOUT}
define texteffect.settle {
  keyframes {
    { scale = "0", opacity = 0 }
    { scale = "1", opacity = 1 }
  }
  timing {
    duration = 0.3
    iterations = 1
    fill = "both"
    stagger_delay = 0.05
  }
}

scene start
  <settle>hello</settle>
end
`;
    const h = createDOMHarness(source);
    const restore = useTimedAnimations(h);
    try {
      await h.ready;
      h.jumpTo("start");
      const beat = h.nextBeat()!;
      const pending = h.display(beat, false);
      await flushMicrotasks(40);

      const letters = Array.from(
        h.overlay.querySelectorAll(".content[data-kind=action] .text .textletter"),
      ) as HTMLElement[];
      expect(letters).toHaveLength(5);
      const fxAnims = letters.map((l) => effectAnimationsFor(l)[0]!);
      expect(fxAnims.every((a) => a && a.playState === "running")).toBe(true);

      await h.display(beat, true);
      await pending;
      await flushMicrotasks(40);

      for (const anim of fxAnims) {
        expect(anim.playState).toBe("finished");
        expect(anim.effect.getComputedTiming().progress).toBe(1);
      }
      for (const letter of letters) {
        expect(letter.style.opacity).toBe("1");
      }
    } finally {
      restore();
      h.dispose();
    }
  });

  test("stopped preview and instant display show one-time effects in their end state, and replay beat plays them", async () => {
    const source = `${LAYOUT}
define texteffect.rise {
  keyframes {
    { translate = "0 10px", opacity = 0 }
    { translate = "0 0", opacity = 1 }
  }
  timing {
    duration = 0.2
    iterations = 1
    fill = "both"
    stagger_delay = 0.05
  }
}

scene start
  <speed=0><rise>hi</rise>
end
`;
    const h = createDOMHarness(source);
    const restore = useTimedAnimations(h);
    try {
      await h.ready;
      const lineIndex = source.split("\n").indexOf("  <speed=0><rise>hi</rise>");
      await h.preview(lineIndex);
      await flushMicrotasks(40);

      const previewLetters = Array.from(
        h.overlay.querySelectorAll(".content[data-kind=action] .text .textletter"),
      ) as HTMLElement[];
      expect(previewLetters.map((el) => el.textContent)).toEqual(["h", "i"]);
      for (const letter of previewLetters) {
        const anim = effectAnimationsFor(letter)[0]!;
        expect(anim).toBeDefined();
        expect(anim.playState).toBe("finished");
        expect(anim.effect.getComputedTiming().progress).toBe(1);
      }

      (h.ui as any).app.previewing = true;
      h.jumpTo("start");
      const beat = h.nextBeat()!;
      const replayDone = h.display(beat, false);
      await flushMicrotasks(40);

      const replayLetters = Array.from(
        h.overlay.querySelectorAll(".content[data-kind=action] .text .textletter"),
      ) as HTMLElement[];
      expect(replayLetters.map((el) => el.textContent)).toEqual(["h", "i"]);
      const replayAnims = replayLetters.map((l) => effectAnimationsFor(l)[0]!);
      expect(replayAnims[0]!.playState).toBe("running");
      expect(replayAnims[1]!.playState).toBe("running");

      await advanceTo(300);
      await replayDone;
      expect(replayAnims[0]!.playState).toBe("finished");
      expect(replayAnims[1]!.playState).toBe("finished");
    } finally {
      restore();
      h.dispose();
    }
  });

  test("paused play holds one-time effects and resumes from the paused point", async () => {
    const source = `${LAYOUT}
define texteffect.grow {
  keyframes {
    { scale = "0", opacity = 0 }
    { scale = "1", opacity = 1 }
  }
  timing {
    duration = 0.2
    iterations = 1
    fill = "both"
  }
}

scene start
  <grow>a</grow>
end
`;
    const h = createDOMHarness(source);
    const restore = useTimedAnimations(h);
    try {
      await h.ready;
      h.jumpTo("start");
      const beat = h.nextBeat()!;
      const playing = h.display(beat, false);
      await flushMicrotasks(40);

      const letter = h.overlay.querySelector(".content[data-kind=action] .text .textletter") as HTMLElement;
      const anim = effectAnimationsFor(letter)[0]!;
      expect(anim).toBeDefined();

      await advanceTo(100);
      expect(anim.playState).toBe("running");
      expect(anim.effect.getComputedTiming().progress).toBeCloseTo(0.5, 3);

      h.ui.onPause();
      expect(anim.playState).toBe("paused");

      await advanceTo(500);
      expect(anim.playState).toBe("paused");
      expect(anim.effect.getComputedTiming().progress).toBeCloseTo(0.5, 3);

      h.ui.onUnpause();
      expect(anim.playState).toBe("running");

      await advanceTo(550);
      expect(anim.playState).toBe("running");
      expect(anim.effect.getComputedTiming().progress).toBeCloseTo(0.75, 3);

      await advanceTo(610);
      await playing;
      expect(anim.playState).toBe("finished");
    } finally {
      restore();
      h.dispose();
    }
  });

  test("a letter under one looping and one one-time effect keeps looping after the one-time effect ends", async () => {
    const source = `${LAYOUT}
scene start
  ~~<pop>hi</pop>~~
end
`;
    const h = createDOMHarness(source);
    const restore = useTimedAnimations(h);
    try {
      await h.ready;
      h.jumpTo("start");
      const beat = h.nextBeat()!;
      const playing = h.display(beat, false);
      await flushMicrotasks(40);

      const css = textEffectSheet(h);
      expect(css).toContain("@keyframes texteffect-wavy");
      expect(css).toContain("animation-iteration-count: infinite;");
      expect(css).not.toContain("@keyframes texteffect-pop");
      expect(css).toContain(".texteffect-pop");

      const letters = Array.from(
        h.overlay.querySelectorAll(".content[data-kind=action] .text .textletter"),
      ) as HTMLElement[];
      expect(letters.map((el) => el.textContent)).toEqual(["h", "i"]);

      const wavySpan = letters[0]!.firstElementChild as HTMLElement;
      const popSpan = wavySpan.firstElementChild as HTMLElement;
      expect(wavySpan.className).toBe("texteffect-wavy");
      expect(popSpan.className).toBe("texteffect-pop");

      const popAnims = letters.map((l) => effectAnimationsFor(l)[0]!);
      expect(popAnims[0]!.effect.target).toBe(popSpan);

      await advanceTo(1000);
      await playing;
      expect(popAnims[0]!.playState).toBe("finished");
      expect(popAnims[1]!.playState).toBe("finished");

      expect(wavySpan.className).toBe("texteffect-wavy");
      expect(wavySpan.isConnected).toBe(true);
      expect(textEffectSheet(h)).toContain("animation-name: texteffect-wavy;");
      expect(textEffectSheet(h)).toContain("animation-iteration-count: infinite;");
    } finally {
      restore();
      h.dispose();
    }
  });

  test("restoring a saved line via onRestore leaves one-time effects in their end state", async () => {
    const source = `${LAYOUT}
scene start
  <pop>hi</pop>
end
`;
    const h = createDOMHarness(source);
    const restore = useTimedAnimations(h);
    try {
      await h.ready;
      h.jumpTo("start");
      const beat = h.nextBeat()!;
      await h.display(beat, true);
      await flushMicrotasks(40);

      const actionEl = h.overlay.querySelector(".content[data-kind=action]") as HTMLElement;
      const textEl = actionEl.querySelector(".text") as HTMLElement;
      textEl.replaceChildren();
      delete (actionEl as any).__sdTxt;
      animations.length = 0;

      await h.game.module.ui.onRestore();
      await flushMicrotasks(40);

      const restoredLetters = Array.from(
        h.overlay.querySelectorAll(".content[data-kind=action] .text .textletter"),
      ) as HTMLElement[];
      expect(restoredLetters.map((el) => el.textContent)).toEqual(["h", "i"]);
      for (const letter of restoredLetters) {
        expect(letter.style.opacity).toBe("1");
        const anim = effectAnimationsFor(letter)[0]!;
        expect(anim).toBeDefined();
        expect(anim.playState).toBe("finished");
        expect(anim.effect.getComputedTiming().progress).toBe(1);
      }
    } finally {
      restore();
      h.dispose();
    }
  });
});
