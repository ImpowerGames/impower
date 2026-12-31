import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { useTimedAnimations } from "./timedAnimation";

const LAYOUT = `replace layout main {
  content #kind=action #clear {
    text
  }
}
`;

async function renderBeat(source: string) {
  const h = createDOMHarness(source);
  const restore = useTimedAnimations(h);
  try {
    await h.ready;
    h.jumpTo("start");
    const beat = h.nextBeat()!;
    await h.display(beat, true);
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

describe("web player DOM playback for inline effect tags (#3242)", () => {
  test("nested effect tags compose movement additively via nested spans and apply inner color directly to the glyph", async () => {
    const { h, restore } = await renderBeat(`${LAYOUT}
define texteffect.outer {
  keyframes {
    { translate = "10px 0", rotate = "10deg", color = "#ff0000" }
    { translate = "10px 0", rotate = "10deg", color = "#ff0000" }
  }
  timing {
    duration = 1
    iterations = "infinite"
  }
}

define texteffect.inner {
  keyframes {
    { translate = "5px 0", rotate = "20deg", color = "#0000ff" }
    { translate = "5px 0", rotate = "20deg", color = "#0000ff" }
  }
  timing {
    duration = 1
    iterations = "infinite"
  }
}

scene start
  <outer><inner>x</inner></outer>
end
`);
    try {
      const css = textEffectSheet(h);
      expect(css).toContain("@keyframes texteffect-outer");
      expect(css).toContain("translate: 10px 0px; rotate: 10deg; color: rgba(255,0,0,1);");
      expect(css).toContain("@keyframes texteffect-inner");
      expect(css).toContain("translate: 5px 0px; rotate: 20deg; color: rgba(0,0,255,1);");

      const letters = Array.from(
        h.overlay.querySelectorAll(".content[data-kind=action] .text .textletter"),
      ) as HTMLElement[];
      expect(letters.map((el) => el.textContent)).toEqual(["x"]);

      const outerSpan = letters[0]!.firstElementChild as HTMLElement;
      expect(outerSpan.className).toBe("texteffect-outer");
      const innerSpan = outerSpan.firstElementChild as HTMLElement;
      expect(innerSpan.className).toBe("texteffect-inner");
      expect(innerSpan.textContent).toBe("x");
      expect(outerSpan.contains(innerSpan)).toBe(true);
      expect(innerSpan.firstChild?.nodeType).toBe(3);

      expect(css).toContain("spark-web-player #game .textletter .texteffect-outer {\n  display: inline-block;\n}");
      expect(css).toContain("spark-web-player #game .textletter .texteffect-inner {\n  display: inline-block;\n}");
    } finally {
      restore();
      h.dispose();
    }
  });

  test("<rainbow>text</rainbow> emits rainbow keyframes and staggered letter spans", async () => {
    const { h, restore } = await renderBeat(`${LAYOUT}
scene start
  <rainbow>text</rainbow>
end
`);
    try {
      const css = textEffectSheet(h);
      expect(css).toContain("@keyframes texteffect-rainbow");
      expect(css).toContain("color: rgba(255,0,0,1);");
      expect(css).toContain("color: rgba(255,255,0,1);");
      expect(css).toContain("color: rgba(0,255,0,1);");
      expect(css).toContain("color: rgba(0,255,255,1);");
      expect(css).toContain("color: rgba(0,0,255,1);");
      expect(css).toContain("color: rgba(255,0,255,1);");
      expect(css).toContain("animation-duration: 2s;");
      expect(css).toContain("animation-delay: calc(0s - var(--letter-index, 0) * 0.06s);");

      const letters = Array.from(
        h.overlay.querySelectorAll(".content[data-kind=action] .text .textletter"),
      ) as HTMLElement[];
      expect(letters.map((el) => el.textContent)).toEqual(["t", "e", "x", "t"]);
      expect(letters.map((el) => el.style.getPropertyValue("--letter-index"))).toEqual([
        "0",
        "1",
        "2",
        "3",
      ]);
      for (const letter of letters) {
        expect(letter.firstElementChild?.className).toBe("texteffect-rainbow");
      }
    } finally {
      restore();
      h.dispose();
    }
  });
});
