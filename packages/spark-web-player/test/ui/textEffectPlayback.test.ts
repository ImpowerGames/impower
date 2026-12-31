import { BatchElementsMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/BatchElementsMessage";
import { WriteTextMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteTextMessage";
import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { advanceTo, useTimedAnimations } from "./timedAnimation";

const LAYOUT = `replace layout main {
  content.told #kind=action #clear {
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

function textEffectSheet(h: { overlay: HTMLElement }): string {
  return (
    h.overlay.ownerDocument.getElementById("spark-texteffect-styles")
      ?.textContent ?? ""
  );
}

describe("web player CSS-class texteffect playback", () => {
  test("~~ab~~ emits .texteffect-wavy with negative infinite stagger and sets only --letter-index on letter spans", async () => {
    const { h, restore } = await renderBeat(
      `${LAYOUT}
scene start
  ~~ab~~
end
`,
      true,
    );
    try {
      const css = textEffectSheet(h);
      expect(css).toContain("@keyframes texteffect-wavy");
      expect(css).toContain("0% { translate: 0px 0px; }");
      expect(css).toContain("50% { translate: 0px -15%; }");
      expect(css).toContain("100% { translate: 0px 0px; }");
      expect(css).toContain("spark-web-player #game .textletter .texteffect-wavy {\n  display: inline-block;\n}");
      expect(css).toContain("spark-web-player #game .texteffect-wavy {");
      expect(css).not.toContain(", .texteffect-wavy");
      expect(css).toContain("animation-name: texteffect-wavy;");
      expect(css).toContain("animation-duration: 0.75s;");
      expect(css).toContain("animation-timing-function: ease-in-out;");
      expect(css).toContain("animation-iteration-count: infinite;");
      expect(css).toContain("animation-delay: calc(0s - var(--letter-index, 0) * 0.06s);");

      const letters = Array.from(
        h.overlay.querySelectorAll(".content[data-kind=action] .text .textletter"),
      ) as HTMLElement[];
      expect(letters.map((el) => el.textContent)).toEqual(["a", "b"]);
      expect(letters[0]!.style.getPropertyValue("--letter-index")).toBe("0");
      expect(letters[1]!.style.getPropertyValue("--letter-index")).toBe("1");
      expect(letters[0]!.style.animationName).toBe("");
      expect(letters[0]!.style.animationDelay).toBe("");
      expect(letters[0]!.style.display).toBe("");

      const fxA = letters[0]!.firstElementChild as HTMLElement;
      const fxB = letters[1]!.firstElementChild as HTMLElement;
      expect(fxA.className).toBe("texteffect-wavy");
      expect(fxA.textContent).toBe("a");
      expect(fxA.style.animationName).toBe("");
      expect(fxB.className).toBe("texteffect-wavy");
      expect(fxB.textContent).toBe("b");
    } finally {
      restore();
      h.dispose();
    }
  });

  test("~~a ::b::~~ renders nested effect spans with independent --letter-index and both effect classes", async () => {
    const { h, restore } = await renderBeat(
      `${LAYOUT}
override texteffect.wavy {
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

override texteffect.shaky {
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
  ~~a ::b::~~
end
`,
      true,
    );
    try {
      const css = textEffectSheet(h);
      expect(css).toContain("@keyframes texteffect-wavy");
      expect(css).toContain("color: rgba(255,0,0,1);");
      expect(css).toContain("@keyframes texteffect-shaky");
      expect(css).toContain("color: rgba(0,0,255,1);");

      const letters = Array.from(
        h.overlay.querySelectorAll(".content[data-kind=action] .text .textletter"),
      ) as HTMLElement[];
      expect(letters.map((el) => el.textContent)).toEqual(["a", " ", "b"]);

      expect(letters[1]!.children.length).toBe(0);
      expect(letters[1]!.style.display).toBe("inline");

      const bLetter = letters[2]!;
      expect(bLetter.style.getPropertyValue("--letter-index")).toBe("2");
      const outer = bLetter.firstElementChild as HTMLElement;
      expect(outer.className).toBe("texteffect-wavy");
      expect(outer.style.getPropertyValue("--letter-index")).toBe("");
      const inner = outer.firstElementChild as HTMLElement;
      expect(inner.className).toBe("texteffect-shaky");
      expect(inner.style.getPropertyValue("--letter-index")).toBe("0");
      expect(inner.textContent).toBe("b");
      expect(outer.contains(inner)).toBe(true);
      expect(inner.firstChild?.nodeType).toBe(3);
    } finally {
      restore();
      h.dispose();
    }
  });

  test("looping opacity texteffect yields to author style overrides and reveals cleanly, while finite effect omits CSS animation rules", async () => {
    const { h, restore } = await renderBeat(
      `${LAYOUT}
override style.main {
  (>> told) {
    (>> .texteffect-wavy) {
      animation_duration = "2s"
    }
  }
}

override texteffect.wavy {
  keyframes {
    { rotate = "-10deg", opacity = 0.5 }
    { rotate = "10deg", opacity = 1 }
  }
  timing {
    duration = 0.5
    delay = 0.1
    iterations = "infinite"
    stagger_delay = 0.04
  }
}

define texteffect.once {
  keyframes {
    { rotate = "-10deg", opacity = 0.5 }
    { rotate = "10deg", opacity = 1 }
  }
  timing {
    duration = 0.5
    delay = 0.1
    iterations = 1
    stagger_delay = 0.04
  }
}

scene start
  ~~hi~~ <once>yo</once>
end
`,
      false,
    );
    try {
      const css = textEffectSheet(h);
      expect(css).toContain("@keyframes texteffect-wavy");
      expect(css).toContain("0% { rotate: -10deg; opacity: 0.5; }");
      expect(css).toContain("100% { rotate: 10deg; opacity: 1; }");
      expect(css).toContain("animation-iteration-count: infinite;");
      expect(css).toContain("animation-delay: calc(0.1s - var(--letter-index, 0) * 0.04s);");
      expect(css).not.toContain("@keyframes texteffect-once");
      expect(css).toContain("spark-web-player #game .textletter .texteffect-once {\n  display: inline-block;\n}");

      const fxStyleEl = h.overlay.ownerDocument.getElementById("spark-texteffect-styles")!;
      const authorStyleEl = Array.from(h.overlay.querySelectorAll("style")).find(
        (el) => el.textContent?.includes(".texteffect-wavy"),
      );
      expect(authorStyleEl).toBeTruthy();
      expect(authorStyleEl!.textContent).toContain(".told");
      expect(authorStyleEl!.textContent).toContain("animation-duration: 2s");
      expect(
        Boolean(fxStyleEl.compareDocumentPosition(authorStyleEl!) & 4),
      ).toBe(true);

      const letters = Array.from(
        h.overlay.querySelectorAll(".content[data-kind=action] .text .textletter"),
      ) as HTMLElement[];
      expect(letters.map((el) => el.textContent)).toEqual(["h", "i", " ", "y", "o"]);
      expect(letters[0]!.firstElementChild?.className).toBe("texteffect-wavy");
      expect(letters[3]!.firstElementChild?.className).toBe("texteffect-once");
      expect(letters[0]!.style.opacity).toBe("1");
      expect(letters[1]!.style.opacity).toBe("0");

      await advanceTo(500);
      expect(letters[0]!.style.opacity).toBe("1");
      expect(letters[1]!.style.opacity).toBe("1");
      expect(letters[1]!.firstElementChild?.className).toBe("texteffect-wavy");
      expect(letters[3]!.style.opacity).toBe("1");
      expect(letters[4]!.style.opacity).toBe("1");
    } finally {
      restore();
      h.dispose();
    }
  });

  test("editing a texteffect with identical text instructions updates stylesheet and rebuilds letters without duplication in batched and unbatched paths", async () => {
    const initialSource = `${LAYOUT}
override texteffect.wavy {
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

      expect(textEffectSheet(h)).toContain("translate: 0px -15%;");
      const initialLetters = Array.from(
        h.overlay.querySelectorAll(".content[data-kind=action] .text .textletter"),
      ) as HTMLElement[];
      expect(initialLetters.map((el) => el.textContent)).toEqual(["h", "i"]);

      await h.edit(editedSource, lineIndex);
      await flushMicrotasks(40);

      expect(textEffectSheet(h)).toContain("rotate: -10deg;");
      expect(textEffectSheet(h)).not.toContain("translate: 0px -15%;");
      const editedLetters = Array.from(
        h.overlay.querySelectorAll(".content[data-kind=action] .text .textletter"),
      ) as HTMLElement[];
      expect(editedLetters.map((el) => el.textContent)).toEqual(["h", "i"]);
      expect(editedLetters[0]).not.toBe(initialLetters[0]);

      const actionEl = h.overlay.querySelector(".content[data-kind=action]") as HTMLElement;
      const sameInstructions = JSON.parse((actionEl as any).__sdTxt);
      const batchUpdatedEffects = {
        wavy: {
          $type: "texteffect" as const,
          $name: "wavy",
          keyframes: [
            { scale: [1.1, 1.1] as [number, number] },
            { scale: [1, 1] as [number, number] },
          ],
          timing: {
            duration: 0.4,
            delay: 0,
            easing: "linear",
            iterations: "infinite" as const,
            direction: "normal" as const,
            fill: "both" as const,
            stagger_delay: 0,
          },
        },
      };
      await h.router.receive(
        BatchElementsMessage.type.notification({
          beat: 99,
          messages: [
            WriteTextMessage.type.request({
              target: "content",
              instructions: sameInstructions,
              instant: true,
              textEffects: batchUpdatedEffects,
            }),
          ],
        }),
      );
      await flushMicrotasks(40);

      expect(textEffectSheet(h)).toContain("scale: 1.1 1.1;");
      const batchLetters = Array.from(
        h.overlay.querySelectorAll(".content[data-kind=action] .text .textletter"),
      ) as HTMLElement[];
      expect(batchLetters.map((el) => el.textContent)).toEqual(["h", "i"]);
      expect(batchLetters[0]).not.toBe(editedLetters[0]);

      const unbatchedUpdatedEffects = {
        wavy: {
          $type: "texteffect" as const,
          $name: "wavy",
          keyframes: [{ opacity: 0.3 }, { opacity: 1 }],
          timing: {
            duration: 0.4,
            delay: 0,
            easing: "linear",
            iterations: "infinite" as const,
            direction: "normal" as const,
            fill: "both" as const,
            stagger_delay: 0,
          },
        },
      };
      await h.router.receive(
        WriteTextMessage.type.request({
          target: "content",
          instructions: sameInstructions,
          instant: true,
          textEffects: unbatchedUpdatedEffects,
        }),
      );
      await flushMicrotasks(40);

      expect(textEffectSheet(h)).toContain("opacity: 0.3;");
      const unbatchedLetters = Array.from(
        h.overlay.querySelectorAll(".content[data-kind=action] .text .textletter"),
      ) as HTMLElement[];
      expect(unbatchedLetters.map((el) => el.textContent)).toEqual(["h", "i"]);
      expect(unbatchedLetters[0]).not.toBe(batchLetters[0]);
    } finally {
      restore();
      h.dispose();
    }
  });
});
