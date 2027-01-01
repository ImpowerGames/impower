import { describe, expect, test } from "vitest";
import type { Clock } from "../../../spark-engine/src/game/core/classes/Clock";
import { Coordinator } from "../../../spark-engine/src/game/core/classes/Coordinator";
import { anchorSelfTargeted, getCSSSelector } from "@impower/spark-dom/src/utils/getStyleContent";
import { neverMatchTogether } from "../../../sparkle-style-transformer/src/utils/sparkleSelectorRelations";
import type { BatchPage } from "../../src/app/managers/BatchPage";
import { SetThemeMessage } from "../../../spark-engine/src/game/modules/ui/classes/messages/SetThemeMessage";
import { stampLeaving } from "../../src/app/utils/leavingStamp";
import { createDOMHarness, flushMicrotasks, type DOMHarness } from "./domTestHarness";
import { underMarks, whileStaying } from "./harness/rootMarks";

const written = (selector: string) => anchorSelfTargeted(getCSSSelector(selector, {}));

describe("@speaker(none) and @variant(none) compile to a root without the mark (#2891)", () => {
  test("each tests that its attribute is absent from the root", () => {
    expect(written("@speaker(none)")).toBe(underMarks("[data-color-scheme]:not([data-line-speaker])"));
    expect(written("@variant(none)")).toBe(underMarks("[data-color-scheme]:not([data-line-variant])"));
    expect(written("@speaker(bunny) @variant(none)")).toBe(
      underMarks('[data-line-speaker="bunny"][data-color-scheme]:not([data-line-variant])'),
    );
  });

  test("a name that only contains the word is still a name", () => {
    expect(written("@speaker(none_other)")).toBe(underMarks('[data-line-speaker="none_other"]'));
  });

  test("a test for no speaker and one for a speaker never hold together", () => {
    expect(neverMatchTogether(["@speaker(none)"], ["@speaker(bunny)"])).toBe(true);
    expect(neverMatchTogether(["@speaker(none)"], ["@variant(none)"])).toBe(false);
  });
});

const SOURCE = `define character.bunny {
  name = "BUNNY"
}

define character.none {
  name = "NOBODY"
}

override config.ui {
  layouts_initial = { "hud" }
}

layout hud {
  frame {
    text "HUD"
  }
}

define style.hud {
  (@speaker(none)) {
    (>> frame) {
      opacity = 0.25
    }
  }
  (@variant(none)) {
    (>> frame) {
      background_color = "neutral95"
    }
  }
}

scene start
  BUNNY [shout]:
    I'm busy!
  The door opens.
  BUNNY:
    Fine.
  $: INT. HALL - DAY
  NOBODY [none]:
    Hello.
  %: CUT TO:
end
`;

const selectorWith = (h: DOMHarness, mark: string): string => {
  const line = [...h.overlay.querySelectorAll("style")]
    .flatMap((style) => (style.textContent ?? "").split("\n"))
    .map((text) => text.trim())
    .find((text) => text.includes(mark) && text.endsWith("{"));
  expect(line, mark).toBeDefined();
  const [, root, target] = /^:where\((.*)\) (.+)$/.exec(whileStaying(line!.slice(0, -1).trim()))!;
  return `${root} ${target!.replaceAll("&", ".hud")}`;
};

async function showBeat(h: DOMHarness) {
  const beat = h.nextBeat();
  expect(beat).toBeDefined();
  new Coordinator(h.game, beat!).onUpdate({ deltaMS: 0 } as Clock);
  await flushMicrotasks(30);
}

const opened = async () => {
  const h = createDOMHarness(SOURCE, 0, { reactive: true, autoOpenAll: false });
  await h.ready;
  await flushMicrotasks(10);
  const speaker = selectorWith(h, ":not([data-line-speaker])");
  const variant = selectorWith(h, ":not([data-line-variant])");
  const frame = () => h.overlay.querySelector(".hud .frame")!;
  return { h, speaker, variant, holds: () => ({ speaker: frame().matches(speaker), variant: frame().matches(variant) }) };
};

describe("a style under @speaker(none) or @variant(none) follows the newest line (#2891)", () => {
  test("it applies while the line has none, and stops at a line that has one", async () => {
    const { h, holds, speaker, variant } = await opened();
    const probe = h.overlay.ownerDocument.createElement("div");
    probe.className = "frame";
    const hud = h.overlay.ownerDocument.createElement("div");
    hud.className = "hud";
    hud.append(probe);
    h.overlay.append(hud);
    expect({ speaker: probe.matches(speaker), variant: probe.matches(variant) }).toEqual({ speaker: true, variant: true });
    hud.remove();
    h.jumpTo("start");
    const seen = [];
    for (let i = 0; i < 6; i++) {
      await showBeat(h);
      seen.push(holds());
    }
    expect(seen).toEqual([
      { speaker: false, variant: false },
      { speaker: true, variant: true },
      { speaker: false, variant: true },
      { speaker: true, variant: true },
      { speaker: false, variant: false },
      { speaker: true, variant: true },
    ]);
  });

  test("an element that leaves is stamped with the root's mark or its absence", async () => {
    const { h } = await opened();
    h.jumpTo("start");
    const leavesUnderNoSpeaker = () => {
      const el = h.overlay.ownerDocument.createElement("div");
      stampLeaving(el, h.overlay);
      return el.matches("[data-leaving][data-color-scheme]:not([data-line-speaker])");
    };
    await showBeat(h);
    expect(leavesUnderNoSpeaker()).toBe(false);
    await showBeat(h);
    expect(leavesUnderNoSpeaker()).toBe(true);
  });
});

describe("the page a batch is measured on reads the color scheme as the drawn page does (#2891)", () => {
  const measured = async (before: string | null, color_scheme?: "system" | "light" | "dark") => {
    const { h } = await opened();
    if (before) {
      h.overlay.setAttribute("data-color-scheme", before);
    } else {
      h.overlay.removeAttribute("data-color-scheme");
    }
    h.overlay.removeAttribute("data-line-speaker");
    const page = (h.ui as unknown as { batchPage(styled: boolean): BatchPage }).batchPage(true);
    page.apply(SetThemeMessage.type.request({ breakpoints: {}, variables: [], ...(color_scheme ? { color_scheme } : {}) }));
    return page.root;
  };

  test.each(["system", undefined] as const)("@speaker(none) holds in the first batch when the theme's scheme is %s", async (scheme) => {
    const root = await measured(null, scheme);
    expect(root.matches("[data-color-scheme]:not([data-line-speaker])")).toBe(true);
    expect(root.getAttribute("data-color-scheme")).toBe("light");
  });

  test("a theme that goes back to the system's scheme replaces the pinned one", async () => {
    expect((await measured("dark", "system")).getAttribute("data-color-scheme")).toBe("light");
  });

  test("a pinned scheme is used as written", async () => {
    expect((await measured(null, "dark")).getAttribute("data-color-scheme")).toBe("dark");
  });
});
