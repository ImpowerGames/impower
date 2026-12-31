import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

async function css(src: string): Promise<string> {
  const h = createDOMHarness(src, 0, { autoOpenAll: true });
  await h.ready;
  await flushMicrotasks(20);
  return [...h.overlay.querySelectorAll("style")]
    .map((s) => s.textContent ?? "")
    .join("\n");
}

const rule = (out: string, selector: string): string => {
  const start = out.indexOf(`${selector} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  return out.slice(start, out.indexOf("}", start) + 1);
};

const variable = (out: string, name: string): string | undefined =>
  out.match(new RegExp(`--theme-animation-${name}:\\s*([^;]*);`))?.[1]?.trim();

const POP = `define animation.pop {
  keyframes {
    (from) { opacity = "0" }
    (to) { opacity = "1" }
  }
  timing { duration = 0.6 }
}
`;

describe("a style's `animation = name` plays the declaration's timing (#2790)", () => {
  test("the animation's declared duration reaches the style's animation", async () => {
    const out = await css(`${POP}define style.box {
  animation = "pop"
}
replace layout main {
  box
}
`);
    expect(rule(out, ".box")).toContain("animation: var(--theme-animation-pop);");
    const value = variable(out, "pop");
    expect(value).toBeDefined();
    expect(value!.split(/\s+/)).toContain("0.6s");
    expect(value!.split(/\s+/).at(-1)).toBe("pop");
  });

  test("every declared timing setting is carried", async () => {
    const out = await css(`define animation.whirl {
  keyframes {
    (from) { rotate = "0deg" }
    (to) { rotate = "360deg" }
  }
  timing {
    duration = 2
    delay = 0.25
    easing = "linear"
    iterations = "infinite"
    direction = "alternate"
    fill = "forwards"
  }
}
define style.box {
  animation = "whirl"
}
replace layout main {
  box
}
`);
    expect(variable(out, "whirl")?.split(/\s+/)).toEqual([
      "2s",
      "cubic-bezier(0,0,1,1)",
      "0.25s",
      "infinite",
      "alternate",
      "forwards",
      "running",
      "whirl",
    ]);
  });

  test("a declared `fill = auto` leaves the shorthand valid CSS", async () => {
    const out = await css(`define animation.fade {
  keyframes {
    (from) { opacity = "0" }
    (to) { opacity = "1" }
  }
  timing {
    duration = 0.6
    fill = "auto"
  }
}
define style.box {
  animation = "fade"
}
replace layout main {
  box
}
`);
    const parts = variable(out, "fade")?.split(/\s+/);
    expect(parts).toContain("0.6s");
    expect(parts).not.toContain("auto");
    expect(parts?.at(-3)).toBe("none");
    expect(parts?.at(-1)).toBe("fade");
  });

  test("a name that is also a fill keyword stays the name when the fill is auto", async () => {
    const out = await css(`define animation.forwards {
  keyframes {
    (from) { opacity = "0" }
    (to) { opacity = "1" }
  }
  timing {
    duration = 0.6
    fill = "auto"
  }
}
define style.box {
  animation = "forwards"
}
replace layout main {
  box
}
`);
    expect(variable(out, "forwards")?.split(/\s+/).slice(-3)).toEqual(["none", "running", "forwards"]);
  });

  test.each(["running", "paused"])(
    "a name that is also a play-state keyword (%s) stays the name",
    async (name) => {
      const out = await css(`define animation.${name} {
  keyframes {
    (from) { opacity = "0" }
    (to) { opacity = "1" }
  }
  timing {
    duration = 0.6
    fill = "auto"
  }
}
define style.box {
  animation = "${name}"
}
replace layout main {
  box
}
`);
      expect(variable(out, name)?.split(/\s+/).slice(-2)).toEqual(["running", name]);
    },
  );

  test("a comma-separated list of names plays each declaration's timing", async () => {
    const out = await css(`${POP}define animation.sway {
  keyframes {
    (from) { rotate = "0deg" }
    (to) { rotate = "10deg" }
  }
  timing {
    duration = 2
    iterations = "infinite"
  }
}
define style.box {
  animation = "pop, sway"
}
replace layout main {
  box
}
`);
    expect(rule(out, ".box")).toContain(
      "animation: var(--theme-animation-pop), var(--theme-animation-sway);",
    );
    expect(variable(out, "sway")?.split(/\s+/)).toContain("infinite");
  });

  test("timing written in the value itself is the animation's whole timing", async () => {
    const out = await css(`${POP}define style.box {
  animation = "0.5s infinite pop"
}
replace layout main {
  box
}
`);
    expect(rule(out, ".box")).toContain("animation: 0.5s infinite pop;");
  });

  test("a longhand set after `animation` still overrides the declared timing", async () => {
    const out = await css(`${POP}define style.box {
  animation = "pop"
  animation_duration = "2s"
}
replace layout main {
  box
}
`);
    const box = rule(out, ".box");
    const shorthand = box.indexOf("animation: var(--theme-animation-pop);");
    const longhand = box.indexOf("animation-duration: 2s;");
    expect(shorthand).toBeGreaterThanOrEqual(0);
    expect(longhand).toBeGreaterThan(shorthand);
  });

  test("a longhand written before `animation` comes before the shorthand, and one written after it follows", async () => {
    const out = await css(`${POP}define style.box {
  animation_delay = "1s"
  animation_fill_mode = "forwards"
  animation = "pop"
  animation_iteration_count = 3
}
replace layout main {
  box
}
`);
    const box = rule(out, ".box");
    const shorthand = box.indexOf("animation: var(--theme-animation-pop);");
    expect(shorthand).toBeGreaterThanOrEqual(0);
    expect(box.indexOf("animation-delay: 1s;")).toBeGreaterThanOrEqual(0);
    expect(box.indexOf("animation-delay: 1s;")).toBeLessThan(shorthand);
    expect(box.indexOf("animation-fill-mode: forwards;")).toBeGreaterThanOrEqual(0);
    expect(box.indexOf("animation-fill-mode: forwards;")).toBeLessThan(shorthand);
    expect(box.indexOf("animation-iteration-count: 3;")).toBeGreaterThan(shorthand);
  });

  test("an animation set in a presence block uses the declared timing", async () => {
    const out = await css(`${POP}define style.box {
  (@show) { animation = "pop" }
}
replace layout main {
  box
}
`);
    expect(out).toContain("animation: var(--theme-animation-pop);");
    expect(variable(out, "pop")?.split(/\s+/)).toContain("0.6s");
  });
});
