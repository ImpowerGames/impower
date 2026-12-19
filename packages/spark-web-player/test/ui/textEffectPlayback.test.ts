import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { animations, useTimedAnimations } from "./timedAnimation";

const SCREEN = `layout main {
  action #clear {
    text
  }
}
`;

async function renderBeat(source: string, instant: boolean) {
  const h = createDOMHarness(source);
  const restore = useTimedAnimations(h);
  try {
    await h.ready;
    h.jumpTo("start");
    const beat = h.nextBeat()!;
    if (instant) {
      await h.display(beat, true);
    } else {
      void h.display(beat, false);
    }
    await flushMicrotasks(40);
    return { h, restore };
  } catch (err) {
    restore();
    h.dispose();
    throw err;
  }
}

describe("web player per-letter texteffect playback", () => {
  test("~~ab~~ letters run Web Animations matching compiled wavy keyframes and stagger", async () => {
    const { h, restore } = await renderBeat(
      `${SCREEN}
scene start
  ~~ab~~
end
`,
      true,
    );
    try {
      const letters = Array.from(
        h.overlay.querySelectorAll(".action .text .textletter"),
      ) as HTMLElement[];
      expect(letters.map((el) => el.textContent)).toEqual(["a", "b"]);
      expect(letters[0]!.style.display).toBe("inline-block");

      const animsA = animations.filter(
        (a) => a.effect.target === letters[0] && (a as any).__sdTextEffect,
      );
      const animsB = animations.filter(
        (a) => a.effect.target === letters[1] && (a as any).__sdTextEffect,
      );
      expect(animsA).toHaveLength(1);
      expect(animsB).toHaveLength(1);

      expect(animsA[0]!.playState).toBe("running");
      expect(animsA[0]!.effect.getKeyframes()).toEqual([
        { translate: "0px 0px" },
        { translate: "0px -15%" },
        { translate: "0px 0px" },
      ]);
      expect(animsA[0]!.effect.getTiming()).toMatchObject({
        duration: 750,
        delay: 0,
        iterations: Infinity,
        easing: "ease-in-out",
      });
      expect(animsB[0]!.playState).toBe("running");
      expect(animsB[0]!.effect.getTiming()).toMatchObject({
        duration: 750,
        delay: -60,
        iterations: Infinity,
      });
    } finally {
      restore();
      h.dispose();
    }
  });

  test("~~::a::~~ runs both effects with movement added and inner winning for opacity and color", async () => {
    const { h, restore } = await renderBeat(
      `${SCREEN}
define texteffect.wavy {
  keyframes {
    { translate = "0 -15%", opacity = 0.4, color = "#ff0000" }
    { translate = "0 0", opacity = 1, color = "#00ff00" }
  }
  timing {
    duration = 0.75
    iterations = "infinite"
    stagger_delay = 0.06
  }
}

define texteffect.shaky {
  keyframes {
    { translate = "2px 2px", opacity = 0.8, color = "#0000ff" }
    { translate = "-2px -2px", opacity = 0.9, color = "#ffffff" }
  }
  timing {
    duration = 0.3
    iterations = "infinite"
    stagger_delay = 0.06
  }
}

scene start
  ~~::a::~~
end
`,
      true,
    );
    try {
      const letters = Array.from(
        h.overlay.querySelectorAll(".action .text .textletter"),
      ) as HTMLElement[];
      expect(letters.map((el) => el.textContent)).toEqual(["a"]);
      const letterAnims = animations.filter(
        (a) => a.effect.target === letters[0] && (a as any).__sdTextEffect,
      );
      expect(letterAnims.length).toBe(3);
      expect(letterAnims.every((a) => a.playState === "running")).toBe(true);

      const added = letterAnims.find(
        (a) => (a.effect.getTiming() as KeyframeEffectOptions).composite === "add",
      );
      expect(added).toBeDefined();
      expect(added!.effect.getKeyframes()).toEqual([
        { translate: "2px 2px" },
        { translate: "-2px -2px" },
      ]);

      const replacedInner = letterAnims.find(
        (a) =>
          (a.effect.getTiming() as KeyframeEffectOptions).composite !== "add" &&
          a.effect.getTiming().duration === 300,
      );
      expect(replacedInner).toBeDefined();
      expect(replacedInner!.effect.getKeyframes()).toEqual([
        { opacity: "0.8", color: "rgba(0, 0, 255, 1)" },
        { opacity: "0.9", color: "rgba(255, 255, 255, 1)" },
      ]);
    } finally {
      restore();
      h.dispose();
    }
  });

  test("redefining texteffect wavy with a rotate keyframe plays rotate keyframes on ~~ text and pauses/resumes with the player", async () => {
    const { h, restore } = await renderBeat(
      `${SCREEN}
define texteffect.wavy {
  keyframes {
    { rotate = "-10deg" }
    { rotate = "10deg" }
  }
  timing {
    duration = 0.5
    iterations = "infinite"
    stagger_delay = 0.04
  }
}

scene start
  ~~hi~~
end
`,
      false,
    );
    try {
      const letters = Array.from(
        h.overlay.querySelectorAll(".action .text .textletter"),
      ) as HTMLElement[];
      const anims = animations.filter(
        (a) => a.effect.target === letters[0] && (a as any).__sdTextEffect,
      );
      expect(anims).toHaveLength(1);
      expect(anims[0]!.effect.getKeyframes()).toEqual([
        { rotate: "-10deg" },
        { rotate: "10deg" },
      ]);
      expect(anims[0]!.playState).toBe("running");

      h.ui.onPause();
      expect(anims[0]!.playState).toBe("paused");

      h.ui.onUnpause();
      expect(anims[0]!.playState).toBe("running");
    } finally {
      restore();
      h.dispose();
    }
  });
});
