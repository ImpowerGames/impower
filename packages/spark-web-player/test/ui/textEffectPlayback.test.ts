import { BatchElementsMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/BatchElementsMessage";
import { WriteTextMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteTextMessage";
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

  test("editing a texteffect with identical text instructions replaces animations without duplicating letters in both batched and unbatched paths", async () => {
    const initialSource = `${SCREEN}
define texteffect.wavy {
  keyframes {
    { translate = "0 -15%" }
    { translate = "0 0" }
  }
  timing {
    duration = 0.75
    iterations = "infinite"
    stagger_delay = 0.06
  }
}

scene start
  ~~hi~~
end
`;
    const editedSource = initialSource
      .replace('translate = "0 -15%"', 'rotate = "-10deg"')
      .replace('translate = "0 0"', 'rotate = "10deg"');
    const h = createDOMHarness(initialSource);
    const restore = useTimedAnimations(h);
    try {
      await h.ready;
      const lineIndex = initialSource.split("\n").indexOf("  ~~hi~~");
      await h.preview(lineIndex);
      await flushMicrotasks(40);

      const initialLetters = Array.from(
        h.overlay.querySelectorAll(".action .text .textletter"),
      ) as HTMLElement[];
      expect(initialLetters.map((el) => el.textContent)).toEqual(["h", "i"]);
      const initialAnims = animations.filter(
        (a) => a.effect.target === initialLetters[0] && (a as any).__sdTextEffect,
      );
      expect(initialAnims).toHaveLength(1);
      expect(initialAnims[0]!.effect.getKeyframes()).toEqual([
        { translate: "0px -15%" },
        { translate: "0px 0px" },
      ]);

      await h.edit(editedSource, lineIndex);
      await flushMicrotasks(40);

      expect(initialAnims[0]!.playState).toBe("idle");
      const editedLetters = Array.from(
        h.overlay.querySelectorAll(".action .text .textletter"),
      ) as HTMLElement[];
      expect(editedLetters.map((el) => el.textContent)).toEqual(["h", "i"]);
      const editedAnims = animations.filter(
        (a) => a.effect.target === editedLetters[0] && (a as any).__sdTextEffect,
      );
      expect(editedAnims).toHaveLength(1);
      expect(editedAnims[0]!.playState).toBe("running");
      expect(editedAnims[0]!.effect.getKeyframes()).toEqual([
        { rotate: "-10deg" },
        { rotate: "10deg" },
      ]);

      const actionEl = h.overlay.querySelector(".action") as HTMLElement;
      const sameInstructions = JSON.parse((actionEl as any).__sdTxt);
      const batchUpdatedEffects = {
        wavy: {
          $type: "texteffect" as const,
          $name: "wavy",
          keyframes: [{ scale: [1.1, 1.1] as [number, number] }, { scale: [1, 1] as [number, number] }],
          timing: { duration: 0.4, delay: 0, easing: "linear", iterations: "infinite" as const, direction: "normal" as const, fill: "both" as const, stagger_delay: 0 },
        },
      };
      await h.router.receive(
        BatchElementsMessage.type.notification({
          beat: 99,
          messages: [
            WriteTextMessage.type.request({
              target: "action",
              instructions: sameInstructions,
              instant: true,
              textEffects: batchUpdatedEffects,
            }),
          ],
        }),
      );
      await flushMicrotasks(40);

      expect(editedAnims[0]!.playState).toBe("idle");
      const batchLetters = Array.from(
        h.overlay.querySelectorAll(".action .text .textletter"),
      ) as HTMLElement[];
      expect(batchLetters.map((el) => el.textContent)).toEqual(["h", "i"]);
      const batchAnims = animations.filter(
        (a) => a.effect.target === batchLetters[0] && (a as any).__sdTextEffect,
      );
      expect(batchAnims).toHaveLength(1);
      expect(batchAnims[0]!.playState).toBe("running");
      expect(batchAnims[0]!.effect.getKeyframes()).toEqual([
        { scale: "1.1 1.1" },
        { scale: "1 1" },
      ]);

      const unbatchedUpdatedEffects = {
        wavy: {
          $type: "texteffect" as const,
          $name: "wavy",
          keyframes: [{ opacity: 0.3 }, { opacity: 1 }],
          timing: { duration: 0.4, delay: 0, easing: "linear", iterations: "infinite" as const, direction: "normal" as const, fill: "both" as const, stagger_delay: 0 },
        },
      };
      await h.router.receive(
        WriteTextMessage.type.request({
          target: "action",
          instructions: sameInstructions,
          instant: true,
          textEffects: unbatchedUpdatedEffects,
        }),
      );
      await flushMicrotasks(40);

      expect(batchAnims[0]!.playState).toBe("idle");
      const unbatchedLetters = Array.from(
        h.overlay.querySelectorAll(".action .text .textletter"),
      ) as HTMLElement[];
      expect(unbatchedLetters.map((el) => el.textContent)).toEqual(["h", "i"]);
      const unbatchedAnims = animations.filter(
        (a) => a.effect.target === unbatchedLetters[0] && (a as any).__sdTextEffect,
      );
      expect(unbatchedAnims).toHaveLength(1);
      expect(unbatchedAnims[0]!.playState).toBe("running");
      expect(unbatchedAnims[0]!.effect.getKeyframes()).toEqual([
        { opacity: "0.3" },
        { opacity: "1" },
      ]);
    } finally {
      restore();
      h.dispose();
    }
  });
});
