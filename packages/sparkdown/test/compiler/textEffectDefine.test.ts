import { describe, expect, test } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import { ChunkStore } from "../../src/program/ChunkStore";
import { compileScript } from "../program/programHarness";
import { coded, isCoded, reportText } from "../reportText";

const SCENE = "\nscene start\n  Hi.\nend\n";

function compileWithErrors(source: string) {
  const { program } = compileScript(`${source}${SCENE}`);
  const diagnostics = Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => ({
      code: d.code,
      severity: d.severity,
      line: d.range.start.line,
      start: d.range.start.character,
      end: d.range.end.character,
      message: reportText(d),
    }));
  const lines = `${source}${SCENE}`.split("\n");
  const errors = diagnostics
    .filter((d) => d.severity === 1)
    .map((d) => ({
      ...d,
      text: (lines[d.line] ?? "").slice(d.start, d.end),
    }));
  return { program, errors };
}

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) collectStrings(v, out);
  }
  return out;
}

describe("texteffect definition lowering and validation", () => {
  test("lowers lengths with units, angles in degrees, colours as four numbers, and defaults stagger_delay to 0", () => {
    const { program, errors } = compileWithErrors(`
define texteffect.wobble {
  keyframes {
    (from) {
      translate = "2px -15%"
      rotate = "-6deg"
      scale = "1.2 0.8"
      opacity = 0.5
      color = "#ff8000"
    }
    (to) {
      translate = "0.5em"
      rotate = "0.25turn"
      scale = 1
      opacity = 1
      color = "rgba(10, 20, 30, 0.5)"
    }
  }
  timing {
    duration = "600ms"
    iterations = "infinite"
  }
}
`);
    expect(errors).toEqual([]);
    const wobble = (program.context as any)?.texteffect?.wobble;
    expect(wobble).toBeDefined();
    expect(wobble.$type).toBe("texteffect");
    expect(wobble.$name).toBe("wobble");
    expect(wobble.keyframes).toEqual([
      {
        offset: 0,
        translate: { x: { value: 2, unit: "px" }, y: { value: -15, unit: "%" } },
        rotate: -6,
        scale: [1.2, 0.8],
        opacity: 0.5,
        color: [255, 128, 0, 1],
      },
      {
        offset: 1,
        translate: { x: { value: 0.5, unit: "em" }, y: { value: 0, unit: "px" } },
        rotate: 90,
        scale: [1, 1],
        opacity: 1,
        color: [10, 20, 30, 0.5],
      },
    ]);
    expect(wobble.timing).toMatchObject({
      duration: 0.6,
      delay: 0,
      easing: "ease",
      iterations: "infinite",
      direction: "normal",
      fill: "both",
      stagger_delay: 0,
    });
  });

  test("child effect with `as parent` inherits parent keyframes and timing", () => {
    const { program, errors } = compileWithErrors(`
define texteffect.wobble {
  keyframes {
    { rotate = "-6deg" }
    { rotate = "6deg" }
  }
  timing {
    duration = 0.6
    iterations = "infinite"
    stagger_delay = 0.08
  }
}

define texteffect.slow_wobble as wobble {
  timing {
    duration = 1.2
  }
}
`);
    expect(errors).toEqual([]);
    const slow = (program.context as any)?.texteffect?.slow_wobble;
    expect(slow.keyframes).toEqual([{ rotate: -6 }, { rotate: 6 }]);
    expect(slow.timing).toMatchObject({
      duration: 1.2,
      iterations: "infinite",
      stagger_delay: 0.08,
    });
  });

  test("reports errors on offending text for disallowed keyframe properties, timing fields, and units without applying them", () => {
    const { program, errors } = compileWithErrors(`
define texteffect.bad {
  keyframes {
    {
      left = "4px"
      translate = "2rem 1vh"
      rotate = "1rad"
      opacity = 0.75
    }
    {
      translate = "2.px"
      rotate = "+10deg"
    }
  }
  timing {
    duration = "1e2ms"
    playback_rate = 2
  }
}
`);
    expect(errors.length).toBeGreaterThanOrEqual(7);
    expect(errors.some((e) => e.text === "left")).toBe(true);
    expect(errors.some((e) => e.text.includes("2rem 1vh"))).toBe(true);
    expect(errors.some((e) => e.text.includes("1rad"))).toBe(true);
    expect(errors.some((e) => e.text.includes("2.px"))).toBe(true);
    expect(errors.some((e) => e.text.includes("+10deg"))).toBe(true);
    expect(errors.some((e) => e.text.includes("1e2ms"))).toBe(true);
    expect(errors.some((e) => e.text === "playback_rate")).toBe(true);

    const bad = (program.context as any)?.texteffect?.bad;
    expect(bad.keyframes).toEqual([{ opacity: 0.75 }, {}]);
    expect(bad.timing.duration).toBe(0);
    expect(bad.timing.playback_rate).toBeUndefined();
  });

  test("empty keyframes = {} compiles to [] on both user defines and the built-in texteffect default", () => {
    const { program, errors } = compileWithErrors(`
define texteffect.empty {
  keyframes = {}
}
`);
    expect(errors).toEqual([]);
    expect((program.context as any)?.texteffect?.empty?.keyframes).toEqual([]);
    expect((program.context as any)?.texteffect?.$default?.keyframes).toEqual([]);
  });

  test("reports errors on offending text for disallowed top-level fields, wrong separator, and header mistakes without applying disallowed fields", () => {
    const { program, errors } = compileWithErrors(`
define texteffect.bad {
  stagger_delay: 0.05
}
`);
    expect(errors.some((e) => e.message === coded("unknown-text-effect-field", { field: "stagger_delay" }))).toBe(true);
    expect(errors.some((e) => e.message === coded("colon-in-field"))).toBe(true);
    const bad = (program.context as any)?.texteffect?.bad;
    expect(bad?.stagger_delay).toBeUndefined();

    const missingBraces = compileWithErrors(`
define texteffect.broken as wavy
`);
    expect(missingBraces.errors.some((e) => e.message === coded("unbraced-define-body"))).toBe(true);

    const missingDot = compileWithErrors(`
define texteffect big_wave as wavy {
}
`);
    expect(
      missingDot.errors.some(
        (e) =>
          e.message === coded("unread-define-header", { header: "define texteffect" }) &&
          e.text.includes("texteffect"),
      ),
    ).toBe(true);

    const unknownKind = compileWithErrors(`
define text_effect.foo {
}
`);
    expect(unknownKind.errors.some((e) => e.code === "define-kind")).toBe(true);
  });

  test("rejects unsafe easing strings and variable references inside texteffect without letting raw values reach runtime", () => {
    const { program, errors } = compileWithErrors(`
var offset = "0 -15%"
var dur = 0.5
var kf_list = {}
var t_block = {}
define texteffect.dyn {
  keyframes {
    { translate = offset, opacity = 0.8, easing = "ease; color: red" }
    { opacity = 1, easing = "ease\\ncolor" }
  }
  timing {
    duration = dur
    easing = 'ease } .other { display: none'
  }
}
define texteffect.dyn_top {
  keyframes = kf_list
  timing = t_block
}
`);
    expect(errors.some((e) => e.text === "offset" && isCoded(e.message, "variable-in-text-effect"))).toBe(true);
    expect(errors.some((e) => e.text === "dur" && isCoded(e.message, "variable-in-text-effect"))).toBe(true);
    expect(errors.some((e) => e.text.includes("ease; color: red") && e.message.includes("easing"))).toBe(true);
    expect(errors.some((e) => e.text.includes("ease\\ncolor") && e.message.includes("easing"))).toBe(true);
    expect(errors.some((e) => e.text.includes("ease } .other") && e.message.includes("easing"))).toBe(true);
    expect(errors.some((e) => e.text === "kf_list")).toBe(true);
    expect(errors.some((e) => e.text === "t_block")).toBe(true);

    const dyn = (program.context as any)?.texteffect?.dyn;
    expect(dyn?.keyframes).toEqual([{ opacity: 0.8 }, { opacity: 1 }]);
    expect(dyn?.timing?.duration).toBe(0);
    expect(dyn?.timing?.easing).toBe("ease");

    const runtime = buildDefinesContext(
      new ChunkStore().runtimeDefines(program.chunks!),
    ) as Record<string, any>;
    expect(runtime["texteffect"]?.dyn?.keyframes).toEqual([{ opacity: 0.8 }, { opacity: 1 }]);
    expect(runtime["texteffect"]?.dyn?.timing).toEqual({});
    expect(runtime["texteffect"]?.dyn_top?.keyframes).toEqual([]);
    expect(runtime["texteffect"]?.dyn_top?.timing).toBeUndefined();
  });

  test("compiled built-in effects wavy and shaky contain no CSS function and no unit string", () => {
    const { program, errors } = compileWithErrors("");
    expect(errors).toEqual([]);
    const wavy = (program.context as any)?.texteffect?.wavy;
    const shaky = (program.context as any)?.texteffect?.shaky;
    expect(wavy).toBeDefined();
    expect(shaky).toBeDefined();
    expect(wavy.timing.stagger_delay).toBe(0.06);
    expect(shaky.timing.stagger_delay).toBe(0.06);
    expect(wavy.keyframes.length).toBe(3);
    expect(shaky.keyframes.length).toBe(11);

    const allStrings = [...collectStrings(wavy), ...collectStrings(shaky)];
    for (const text of allStrings) {
      expect(text, `unexpected CSS function in ${text}`).not.toMatch(/\(/);
      expect(
        text,
        `unexpected numeric unit string in ${text}`,
      ).not.toMatch(/^-?(?:\d+(?:\.\d*)?|\.\d+)(?:em|px|%|ms|s|deg|turn|rad|vh|vw|rem)$/i);
    }
  });
});
