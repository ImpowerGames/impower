import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { bindMorph, morphImages, morphLooks } from "../../src/compiler/morph/bindMorph";
import { normalizeMorphKeyframes } from "../../src/compiler/morph/normalizeMorphKeyframes";
import { parseMorphRecipe } from "../../src/morph/recipe";
import { withReadValues } from "../../src/compiler/syntax/contextEntries";
import { compileSource } from "./compileSnapshot";
import { coded, isCoded, isReport, reportText, reported } from "../reportText";
import { isMorphReport } from "./morphReports";

const URI = "file:///main.sd";

const PORTRAIT = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="face.happy default" id="happy">
  <g data-name="eyelash_left eyes.open default" id="la"/>
  <g data-name="eyelash_left eyes.closed" id="lc"/>
  <g data-name="eyelash_right eyes.open default" id="ra"/>
  <g data-name="eyelash_right eyes.closed" id="rc"/>
  <g data-name="eyeball_white_left eyes.open" id="wl"/>
  <g data-name="eyeball_shadow_left eyes.open" id="sl"/>
  <g data-name="pupil_left eyes.open" id="pl"/>
  <g data-name="eyeball_white_right eyes.open" id="wr"/>
  <g data-name="eyeball_shadow_right eyes.open" id="sr"/>
  <g data-name="pupil_right eyes.open" id="pr"/>
  <g data-name="creases" id="cr"/>
  <g data-name="eyebrows" id="eb"/>
  <g data-name="nose" id="no"/>
</g>
<g data-name="face.sleepy" id="sleepy">
  <g data-name="lids eyes.closed default" id="sl-lids"/>
  <g data-name="lids eyes.open" id="sl-open"/>
</g>
</svg>`;

const BLINK = `define morph.blink {
  blend = "morph"
  method = "bend"
  fallback = "fade"

  layers {
    creases {
      fallback = "scale"
    }
  }

  keyframes {
    (0%) {
      eyes {
        state = "eyes.open"
      }
      eyebrows {
        translate = "0 0"
      }
      nose {
        translate = "0 0"
      }
    }
    (33.333%) {
      eyes {
        state = "eyes.closed"
      }
      eyebrows {
        translate = "0 8px"
      }
      nose {
        translate = "0 -2px"
      }
    }
    (100%) {
      eyes {
        state = "eyes.open"
      }
      eyebrows {
        translate = "0 0"
      }
      nose {
        translate = "0 0"
      }
    }
  }

  timing {
    duration = 0.25
    easing = "steps(3)"
    delay = 0.7
    iterations = "infinite"
    iteration_delay_min = 0.2
    iteration_delay_max = 6
  }

  clips {
    {
      between {
        "eyelash_left"
      }
      targets {
        "eyeball_white_left"
        "eyeball_shadow_left"
        "pupil_left"
      }
    }
    {
      between {
        "eyelash_right"
      }
      targets {
        "eyeball_white_right"
        "eyeball_shadow_right"
        "pupil_right"
      }
    }
  }
}
`;

type Image = { name: string; svg: string };

const withStart = (text: string) =>
  /^scene start$/m.test(text) ? text : `${text}${text.endsWith("\n") ? "" : "\n"}scene start\nend\n`;

function compile(text: string, images: Image[] = [{ name: "bunny", svg: PORTRAIT }]) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: withStart(text), version: 1, languageId: "sparkdown" },
      ...images.map((image) => ({
        uri: `file:///${image.name}.svg`,
        type: "image",
        name: image.name,
        ext: "svg",
        data: image.svg,
      })),
    ],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

interface Found {
  message: string;
  severity: number | undefined;
  code: string | number | undefined;
  line: number;
  character: number;
  text: string;
}

function diagnosticsOf(text: string, images?: Image[]): Found[] {
  const program = compile(text, images);
  const lines = text.split("\n");
  return (program.diagnostics?.[URI] ?? []).map((d) => {
    const { start, end } = d.range;
    return {
      message: reportText(d),
      severity: d.severity,
      code: d.code,
      line: start.line,
      character: start.character,
      text:
        start.line === end.line
          ? lines[start.line]!.slice(start.character, end.character)
          : lines[start.line]!.slice(start.character),
    };
  });
}

function morphDiagnostics(text: string, images?: Image[]): Found[] {
  return diagnosticsOf(text, images).filter((d) => isMorphReport(d));
}

const isUnfit = (message: string) =>
  isCoded(message, "image-without-morph-group", "image-without-morph-state", "look-without-morph-state", "look-without-morph-states");

function structOf(source: string, name: string): any {
  const entry = compileSource(source).find((e) => e.block?.context?.["morph"]?.[name]);
  return entry?.block?.context?.["morph"]?.[name];
}

describe("morph block lowering", () => {
  test("the canonical example lowers with its policies, literal states, offsets, timing and secondary containers", () => {
    const struct = structOf(BLINK, "blink");
    expect(struct).toMatchObject({
      $type: "morph",
      $name: "blink",
      blend: "morph",
      method: "bend",
      fallback: "fade",
      layers: { creases: { fallback: "scale" } },
      timing: {
        duration: 0.25,
        easing: "steps(3)",
        delay: 0.7,
        iterations: "infinite",
        iteration_delay_min: 0.2,
        iteration_delay_max: 6,
      },
      clips: [
        {
          between: ["eyelash_left"],
          targets: ["eyeball_white_left", "eyeball_shadow_left", "pupil_left"],
        },
        {
          between: ["eyelash_right"],
          targets: ["eyeball_white_right", "eyeball_shadow_right", "pupil_right"],
        },
      ],
    });
    expect(struct.$extends).toBeUndefined();
    expect(struct.keyframes.map((k: any) => k.eyes.state)).toEqual(["open", "closed", "open"]);
    expect(struct.keyframes.map((k: any) => k.offset)).toEqual([0, 33.333 / 100, 1]);
    expect(struct.keyframes[1].eyebrows).toEqual({ translate: "0 8px" });
    expect(struct.keyframes[1].nose).toEqual({ translate: "0 -2px" });
  });

  test("an explicit parent is kept as `$extends`", () => {
    const struct = structOf(
      `define morph.slow as blink {
  timing {
    duration = 1
  }
}
`,
      "slow",
    );
    expect(struct.$extends).toBe("blink");
  });

  test("list and from/to keyframes normalize to the same poses", () => {
    const keyed = structOf(
      `define morph.m {
  keyframes {
    (from) {
      eyes {
        state = "open"
      }
    }
    (50%) {
      eyes {
        state = "closed"
      }
    }
    (to) {
      eyes {
        state = "open"
      }
    }
  }
}
`,
      "m",
    );
    const listed = structOf(
      `define morph.m {
  keyframes {
    {
      eyes {
        state = "open"
      }
    }
    {
      eyes {
        state = "closed"
      }
    }
    {
      eyes {
        state = "open"
      }
    }
  }
}
`,
      "m",
    );
    expect(listed.keyframes[0].offset).toBeUndefined();
    expect(normalizeMorphKeyframes(listed.keyframes)).toEqual(keyed.keyframes);

  });

  test("lists with the same explicit offsets are equal as written", () => {
    const listed = structOf(
      `define morph.m {
  keyframes {
    {
      offset = 0
      eyes {
        state = "open"
      }
    }
    {
      offset = 1
      eyes {
        state = "closed"
      }
    }
  }
}
`,
      "m",
    );
    const keyed = structOf(
      `define morph.m {
  keyframes {
    (from) {
      eyes {
        state = "open"
      }
    }
    (to) {
      eyes {
        state = "closed"
      }
    }
  }
}
`,
      "m",
    );
    expect(listed.keyframes).toEqual(keyed.keyframes);
  });

  test("omitted offsets are spaced between authored ones", () => {
    expect(
      normalizeMorphKeyframes([{}, {}, { offset: 0.8 }, {}]).map((k) => k["offset"]),
    ).toEqual([0, 0.4, 0.8, 1]);
  });
});

describe("literal state values", () => {
  const stateOf = (value: string) =>
    structOf(
      `define morph.m {
  method = "match"
  keyframes {
    (from) {
      eyes {
        state = ${value}
      }
    }
    (to) {
      eyes {
        state = "open"
      }
    }
  }
}
`,
      "m",
    ).keyframes[0].eyes.state;

  test.each([
    [`"01"`, "01"],
    [`"closed"`, "closed"],
    [`"eyes.closed"`, "closed"],
    [`"true"`, "true"],
    [`"1.50"`, "1.50"],
    [`"open_wide"`, "open_wide"],
    [`"closed" -- a note`, "closed"],
  ])("`state = %s` is the literal state %j", (value, expected) => {
    expect(stateOf(value)).toBe(expected);
  });

  test("a different group prefix is reported where it is written and not stripped", () => {
    const text = `define morph.m {
  method = "match"
  keyframes {
    (from) {
      eyes {
        state = "mouth.closed"
      }
    }
    (to) {
      eyes {
        state = "open"
      }
    }
  }
}
`;
    expect(structOf(text, "m").keyframes[0].eyes.state).toBe("mouth.closed");
    const found = morphDiagnostics(text).find((d) => isCoded(d.message, "pose-state-of-other-group"));
    expect(found).toMatchObject({ line: 5, text: '"mouth.closed"', severity: 1 });
  });

  test("ordinary animation and style values keep their coercion", () => {
    const animation = compileSource(`define animation.a {
  target = layer.self
  timing {
    iterations = 01
  }
}
`).find((e) => e.block?.context?.["animation"]?.["a"])!.block!.context!["animation"]!["a"];
    expect(withReadValues(animation).target).toEqual({ $type: "layer", $name: "self" });
    expect(animation.timing.iterations).toBe(1);
  });

  test("clip labels stay literal text", () => {
    const struct = structOf(
      `define morph.m {
  clips {
    {
      between {
        01
        "eyes.closed"
      }
      targets {
        true
      }
    }
  }
}
`,
      "m",
    );
    expect(struct.clips[0]).toEqual({ between: ["01", "eyes.closed"], targets: ["true"] });
  });
});

describe("morph inheritance", () => {
  test("the builtin supplies policy and timing defaults, and `method` is required", () => {
    const text = `define morph.m {
  keyframes {
    (from) {
      eyes {
        state = "open"
      }
    }
    (to) {
      eyes {
        state = "closed"
      }
    }
  }
}
`;
    const program = compile(text);
    expect(program.context?.["morph"]?.["m"]).toMatchObject({
      blend: "morph",
      fallback: "fade",
      timing: { duration: 0.25, delay: 0, easing: "ease-out", iterations: 1, direction: "normal" },
    });
    expect(program.context?.["morph"]?.["m"].timing.iteration_delay_min).toBeUndefined();
    const found = morphDiagnostics(text).find((d) => isReport(d.message, "morph-without-method"));
    expect(found).toMatchObject({ line: 0, text: "m", severity: 1 });
  });

  test("a parent's method and keyframes satisfy a child", () => {
    const text = `${BLINK}
define morph.slow as blink {
  timing {
    duration = 1
  }
}
`;
    expect(morphDiagnostics(text)).toEqual([]);
  });

  test("a parent morph supplies what the child leaves out", () => {
    const text = `define morph.base {
  method = "bend"
}

define morph.child as base {
  keyframes {
    (from) {
      eyes {
        state = "open"
      }
    }
    (to) {
      eyes {
        state = "closed"
      }
    }
  }
}
`;
    expect(morphDiagnostics(text).filter((d) => d.line > 2)).toEqual([]);
  });

  test("invalid values in a parent morph are reported where the parent writes them, not on the child's `as`", () => {
    const text = `define morph.base {
  method = "bogus"
  timing { duration = -1 }
}

define morph.child as base {
  keyframes {
    (from) {
      eyes {
        state = "open"
      }
    }
    (to) {
      eyes {
        state = "closed"
      }
    }
  }
}
`;
    const found = morphDiagnostics(text).filter((d) => d.severity === 1);
    expect(found.map((d) => d.line)).toEqual(expect.arrayContaining([1, 2]));
    expect(found.filter((d) => d.line > 3)).toEqual([]);
  });

  const CHILD_KEYFRAMES = `  keyframes {
    (from) {
      eyes {
        state = "open"
      }
    }
    (to) {
      eyes {
        state = "closed"
      }
    }
  }
`;

  test("a value the child sets itself is not reported as inherited", () => {
    const text = `define morph.base {
  method = "bogus"
  timing { duration = -1 }
}

define morph.child as base {
  method = "match"
  timing {
    duration = 1
  }
${CHILD_KEYFRAMES}}
`;
    expect(morphDiagnostics(text).filter((d) => d.message.includes("-inherited"))).toEqual([]);
  });

  test("a value invalid in a grandparent morph is reported only where it is written", () => {
    const text = `define morph.base {
  method = "bogus"
}

define morph.middle as base {
  fallback = "cut"
}

define morph.child as middle {
${CHILD_KEYFRAMES}}
`;
    const found = morphDiagnostics(text).filter((d) => d.severity === 1);
    expect(found.map((d) => d.line)).toContain(1);
    expect(found.filter((d) => d.line > 7)).toEqual([]);
  });

  test("an inherited delay range is reported where the parent writes it and on the `as` that brings it in", () => {
    const text = `define morph.base {
  method = "bend"
  timing { iteration_delay_min = 5, iteration_delay_max = 1 }
}

define morph.child as base {
${CHILD_KEYFRAMES}}
`;
    const found = morphDiagnostics(text).filter((d) => isReport(d.message, "reversed-iteration-delay"));
    expect(found).toEqual([
      expect.objectContaining({ line: 2, text: "iteration_delay_max" }),
      expect.objectContaining({ line: 5, text: "base" }),
    ]);
  });

  test("a duration below one millisecond is reported on the field, and one at the minimum compiles", () => {
    const below = morphDiagnostics(withBraceKeyframes(TWO_POSES_BRACED, "  timing { duration = 0.0000001 }\n")).filter(
      (d) => isCoded(d.message, "too-short-duration", "too-short-duration-inherited"),
    );
    expect(below).toEqual([expect.objectContaining({ severity: 1, text: "0.0000001" })]);
    expect(
      morphDiagnostics(withBraceKeyframes(TWO_POSES_BRACED, "  timing { duration = 0.001 }\n")).filter((d) =>
        d.message.includes("duration"),
      ),
    ).toEqual([]);
  });

  test("an inherited duration below the minimum is reported where the parent writes it and on the `as` that brings it in", () => {
    const text = `define morph.base {
  method = "bend"
  timing { duration = 0.0000001 }
}

define morph.child as base {
${CHILD_KEYFRAMES}}
`;
    const found = morphDiagnostics(text).filter((d) => isCoded(d.message, "too-short-duration", "too-short-duration-inherited"));
    expect(found).toEqual([
      expect.objectContaining({ line: 2, text: "0.0000001" }),
      expect.objectContaining({ line: 5, text: "base" }),
    ]);
    expect(found[1]!.message).toEqual(reported("too-short-duration-inherited"));
  });

  test("a parent morph's invalid value is reported once, where it is written", () => {
    const text = `define morph.base {
  method = "bogus"
}

define morph.middle as base {
${CHILD_KEYFRAMES}}

define morph.child as middle {
  fallback = "cut"
}
`;
    const found = morphDiagnostics(text).filter((d) => d.severity === 1);
    expect(found.map((d) => d.line)).toContain(1);
    expect(found.filter((d) => d.line > 2)).toEqual([]);
  });

  test("an unknown parent is reported", () => {
    const found = diagnosticsOf(`define morph.child as nowhere {
  method = "bend"
${CHILD_KEYFRAMES}}
`);
    expect(found.find((d) => d.text === "nowhere")).toMatchObject({
      severity: 2,
      message: reported("unknown-morph-parent", { name: "nowhere" }),
    });
  });

  test("an authored block replaces the builtin of the same type and name", () => {
    const found = diagnosticsOf(`override animation.fadein {
  timing {
    duration = 9
  }
}
`);
    expect(found.filter((d) => d.severity === 1)).toEqual([]);
  });

  test("a parent's name may be shared by another type's block and by a variable", () => {
    const text = `store base = 7

define animation.base {
  timing {
    duration = 1
  }
}

define animation.child as base {
  timing {
    duration = 2
  }
}

define theme.base {
  colors {
    primary = "red"
  }
}

${BLINK.replace("define morph.blink {", "define morph.base {")}
define morph.slow as base {
  timing {
    duration = 1
  }
}
`;
    const found = diagnosticsOf(text);
    expect(found.filter((d) => isCoded(d.message, "repeated-property") || d.message.startsWith("Duplicate identifier"))).toEqual([]);
    expect(found.filter((d) => d.severity === 1)).toEqual([]);
  });

  test("a label that morphs under a non-morph root needs its own method", () => {
    const text = `define morph.m {
  blend = "fade"
  layers {
    creases {
      blend = "morph"
    }
  }
  keyframes {
    (from) {
      eyes {
        state = "open"
      }
    }
    (to) {
      eyes {
        state = "closed"
      }
    }
  }
}
`;
    const found = morphDiagnostics(text).find((d) => isReport(d.message, "layer-without-method"));
    expect(found).toMatchObject({ line: 3, text: "creases" });
    expect(morphDiagnostics(text.replace('blend = "morph"', 'blend = "morph"\n      method = "trace"'))).toEqual([]);
  });

  test("the builtin prototype itself is not checked", () => {
    const program = compile("");
    expect(program.context?.["morph"]?.["$default"]).toBeDefined();
    expect(program.diagnostics?.[URI] ?? []).toEqual([]);
  });

  test("the reserved `morph` root name is refused like other builtin types", () => {
    expect(diagnosticsOf("store morph = 1\n").map((d) => d.message)).toContain(
      "Duplicate identifier `morph`. A builtin define named `morph` already exists",
    );
  });

  test("`morph.blink` stays a reference in an expression", () => {
    const text = `${BLINK}
function _chosen()
  return morph.blink
end
`;
    const program = compile(text);
    expect(Object.keys(program.context?.["morph"] ?? {}).sort()).toEqual(["$default", "blink"]);
    expect(diagnosticsOf(text)).toEqual([]);
  });

  test("the whole chain supplies what a morph leaves out", () => {
    const text = `define morph.base {
  method = "trace"
  keyframes {
    (from) {
      eyes {
        state = "open"
      }
    }
    (to) {
      eyes {
        state = "closed"
      }
    }
  }
}

define morph.middle as base {
  fallback = "cut"
}

define morph.leaf as middle {
  timing {
    duration = 1
  }
}
`;
    expect(morphDiagnostics(text)).toEqual([]);
  });
});

const BLINK_BRACED = `define morph.blink {
  blend = "morph"
  method = "bend"
  fallback = "fade"

  layers {
    creases { fallback = "scale" }
  }

  keyframes {
    (0%) {
      eyes { state = "eyes.open" }
      eyebrows { translate = "0 0" }
      nose { translate = "0 0" }
    }
    (33.333%) {
      eyes { state = "eyes.closed" }
      eyebrows { translate = "0 8px" }
      nose { translate = "0 -2px" }
    }
    (100%) {
      eyes { state = "eyes.open" }
      eyebrows { translate = "0 0" }
      nose { translate = "0 0" }
    }
  }

  timing {
    duration = 0.25
    easing = "steps(3)"
    delay = 0.7
    iterations = "infinite"
    iteration_delay_min = 0.2
    iteration_delay_max = 6
  }

  clips {
    { between { "eyelash_left" }, targets { "eyeball_white_left", "eyeball_shadow_left", "pupil_left" } }
    { between { "eyelash_right" }, targets { "eyeball_white_right", "eyeball_shadow_right", "pupil_right" } }
  }
}
`;

const withBraceKeyframes = (keyframes: string, extra = "") => `define morph.m {
  method = "match"
${extra}  keyframes {
${keyframes}  }
}
`;

const TWO_POSES_BRACED = `    (from) { eyes { state = "open" } }
    (to) { eyes { state = "closed" } }
`;

describe("morph blocks written with braces", () => {
  test("the canonical example lowers to the struct of its indented form", () => {
    expect(structOf(BLINK_BRACED, "blink")).toEqual(structOf(BLINK, "blink"));
    expect(diagnosticsOf(BLINK_BRACED)).toEqual([]);
  });

  test.each([
    ["unknown root field", "  speed = 2\n", reported("unknown-morph-field", { field: "speed" }), "speed"],
    ["timing field at the root", "  duration = 2\n", reported("misplaced-timing-field", { field: "duration" }), "duration"],
    ["policy inside timing", '  timing { method = "bend" }\n', reported("misplaced-policy-field", { field: "method" }), "method"],
    ["state at the root", '  state = "open"\n', reported("misplaced-container-field", { field: "state" }), "state"],
    ["unknown blend", '  blend = "melt"\n', reported("unknown-morph-value", { value: '"melt"', field: "blend" }), '"melt"'],
    ["fallback cannot be morph", '  fallback = "morph"\n', reported("unknown-morph-value", { value: '"morph"', field: "fallback" }), '"morph"'],
    ["unknown method", '  layers { creases { method = "taper" } }\n', reported("unknown-morph-value", { value: '"taper"', field: "method" }), '"taper"'],
    ["string duration", "  timing { duration = \"0.25s\" }\n", reported("timing-value-as-text"), "\"0.25s\""],
    ["zero duration", "  timing { duration = 0 }\n", reported("non-positive-time", { field: "duration" }), "0"],
    ["negative delay", "  timing { delay = -1 }\n", reported("negative-time", { field: "delay" }), "-1"],
    ["fractional iterations", "  timing { iterations = 1.5 }\n", reported("invalid-iterations"), "1.5"],
    ["unknown direction", '  timing { direction = "backwards" }\n', reported("unknown-morph-value", { value: '"backwards"', field: "direction" }), '"backwards"'],
    ["unknown easing", '  timing { easing = "bouncy" }\n', reported("unknown-easing", { easing: "bouncy" }), '"bouncy"'],
    ["bad steps", '  timing { easing = "steps(0)" }\n', reported("invalid-steps"), '"steps(0)"'],
    ["bad cubic-bezier", '  timing { easing = "cubic-bezier(2, 0, 1, 1)" }\n', reported("cubic-bezier-x-out-of-range"), '"cubic-bezier(2, 0, 1, 1)"'],
    ["unpaired bound", "  timing { iteration_delay_min = 1 }\n", reported("unpaired-iteration-delay", { field: "iteration_delay_min", field_missing: "iteration_delay_max" }), "iteration_delay_min"],
    ["reversed bounds", '  timing { iteration_delay_min = 3, iteration_delay_max = 1 }\n', reported("reversed-iteration-delay", { delay_max: 1 }), "iteration_delay_max"],
    ["negative bound", '  timing { iteration_delay_min = -1, iteration_delay_max = 1 }\n', reported("negative-time", { field: "iteration_delay_min" }), "-1"],
    ["scalar layers entry", '  layers { creases = "scale" }\n', reported("bare-value-in-layers", { label: "creases", container: "creases" }), 'creases = "scale"'],
    ["unknown layer policy field", "  layers { creases { duration = 1 } }\n", reported("misplaced-timing-field", { field: "duration" }), "duration"],
  ])("%s", (_name, extra, message, text) => {
    const found = morphDiagnostics(withBraceKeyframes(TWO_POSES_BRACED, extra)).find((d) =>
      message.asymmetricMatch(d.message),
    );
    expect(found, JSON.stringify(morphDiagnostics(withBraceKeyframes(TWO_POSES_BRACED, extra)))).toBeDefined();
    expect(found!.text).toBe(text);
  });

  test.each([
    [
      "a scalar shorthand pose",
      '    (from) { eyes = "closed" }\n    (to) { eyes { state = "open" } }\n',
      reported("bare-value-in-keyframe"),
      'eyes = "closed"',
    ],
    [
      "a scalar list keyframe",
      '    0.5\n    { eyes { state = "open" } }\n',
      reported("invalid-keyframe"),
      "0.5",
    ],
    [
      "an empty container",
      '    (from) { eyes {} }\n    (to) { eyes { state = "open" } }\n',
      reported("empty-pose-container"),
      "eyes {}",
    ],
    [
      "the historical `option` field",
      '    (from) { eyes { option = "closed" } }\n    (to) { eyes { state = "open" } }\n',
      reported("option-in-pose-container"),
      "option",
    ],
    [
      "an offset above 1",
      '    { offset = 1.5, eyes { state = "open" } }\n    { eyes { state = "closed" } }\n',
      reported("keyframe-position-out-of-range", { position: "150%" }),
      "1.5",
    ],
    [
      "decreasing offsets",
      '    { offset = 0.6, eyes { state = "open" } }\n    { offset = 0.4, eyes { state = "closed" } }\n',
      reported("decreasing-keyframe-offset"),
      "0.4",
    ],
    [
      "a 3D translate",
      '    (from) { nose { translate = "0 0 5px" } }\n    (to) { nose { translate = "0 0" } }\n',
      reported("layer-property-in-three-dimensions", { property: "translate" }),
      '"0 0 5px"',
    ],
    [
      "a 3D transform function",
      '    (from) { nose { transform = "rotateX(20deg)" } }\n    (to) { nose { transform = "none" } }\n',
      reported("transform-in-three-dimensions"),
      '"rotateX(20deg)"',
    ],
    [
      "an unsupported layer property",
      '    (from) { nose { perspective = "100px" } }\n    (to) { nose { translate = "0 0" } }\n',
      reported("unknown-morph-field", { field: "perspective" }),
      "perspective",
    ],
    [
      "opacity above 1",
      '    (from) { nose { opacity = 2 } }\n    (to) { nose { opacity = 1 } }\n',
      reported("layer-opacity-out-of-range"),
      "2",
    ],
    [
      "a keyframe block without positions or items",
      '    eyes { state = "open" }\n',
      reported("unpositioned-keyframe"),
      "keyframes",
    ],
  ])("%s", (_name, keyframes, message, text) => {
    const found = morphDiagnostics(withBraceKeyframes(keyframes)).find((d) =>
      message.asymmetricMatch(d.message),
    );
    expect(found, JSON.stringify(morphDiagnostics(withBraceKeyframes(keyframes)))).toBeDefined();
    expect(found!.text).toBe(text);
  });

  test("fewer than two poses", () => {
    const found = morphDiagnostics(
      withBraceKeyframes('    (from) { eyes { state = "open" } }\n'),
    ).find((d) => isReport(d.message, "too-few-keyframes"));
    expect(found?.text).toBe("keyframes");
  });

  test("clip entries need both label lists and cannot clip their own edges", () => {
    const text = withBraceKeyframes(
      TWO_POSES_BRACED,
      '  clips {\n    { between { "eyelash_left" }, targets { "eyelash_left" } }\n    { targets { "pupil_left" } }\n  }\n',
    );
    const found = morphDiagnostics(text);
    expect(found.find((d) => isReport(d.message, "clip-of-own-edge"))).toMatchObject({
      line: 3,
      text: '"eyelash_left"',
      character: text.split("\n")[3]!.lastIndexOf('"eyelash_left"'),
    });
    expect(found.find((d) => isReport(d.message, "clip-without-labels"))).toMatchObject({
      line: 4,
      text: '{ targets { "pupil_left" } }',
    });
  });
});

const TWO_FOLDERS = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="face.happy default" id="happy">
  <g data-name="lids eyes.open default" id="h-open"/>
  <g data-name="lids eyes.closed" id="h-closed"/>
</g>
<g data-name="face.sleepy" id="sleepy">
  <g data-name="lids eyes.closed default" id="s-closed"/>
  <g data-name="lids eyes.open" id="s-open"/>
</g>
</svg>`;

const WIDE = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="lids eyes.open default" id="open"/>
<g data-name="lids eyes.closed" id="closed"/>
</svg>`;

const NO_CLOSED = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="lids eyes.open default" id="open"/>
<g data-name="lids eyes.squint" id="squint"/>
</svg>`;

const NO_GROUPS = `<svg xmlns="http://www.w3.org/2000/svg"><g data-name="tree" id="tree"/></svg>`;

const MOUTH_ONLY = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="lips mouth.open default" id="open"/>
<g data-name="lips mouth.closed" id="closed"/>
</svg>`;

const EYES_AND_MOUTH = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="lids eyes.open default" id="open"/>
<g data-name="lids eyes.closed" id="closed"/>
<g data-name="lips mouth.open default" id="mopen"/>
<g data-name="lips mouth.closed" id="mclosed"/>
</svg>`;

const SIMPLE_BLINK = `define morph.blink {
  method = "bend"
  keyframes {
    (from) {
      eyes {
        state = "open"
      }
    }
    (50%) {
      eyes {
        state = "closed"
      }
    }
    (to) {
      eyes {
        state = "open"
      }
    }
  }
}
`;

const bindingOf = (text: string, images: Image[]) => {
  const program = compile(text, images);
  return bindMorph(morphLooks(program.context!), program.context!["morph"]!["blink"], morphImages(program.context!));
};

describe("morph binding", () => {
  test("a variant rests each driven group in the morph's rest, the state of the last keyframe that names it", () => {
    const binding = bindingOf(SIMPLE_BLINK, [{ name: "bunny", svg: TWO_FOLDERS }]);
    const bunny = binding.candidates.find((c) => c.image === "bunny")!;
    expect(bunny.compatible).toBe(true);
    const base = bunny.variants.find((v) => v.name === "bunny")!;
    expect(base.status).toBe("active");
    expect(base.rest).toEqual({ eyes: "open" });
  });

  test("a variant resting in another state plays the morph, whatever its folders rest in", () => {
    const text = `${SIMPLE_BLINK}
scene start
  [[bunny:sleepy]]
  [[bunny:eyes.closed]]
end
`;
    const binding = bindingOf(text, [{ name: "bunny", svg: TWO_FOLDERS }]);
    const variants = binding.candidates[0]!.variants;
    expect(variants.find((v) => v.name === "bunny:sleepy")?.status).toBe("active");
    expect(variants.find((v) => v.name === "bunny:eyes.closed")?.status).toBe("active");
    const warnings = morphDiagnostics(text, [{ name: "bunny", svg: TWO_FOLDERS }]);
    expect(warnings.filter((d) => isUnfit(d.message))).toEqual([]);
  });

  test("folders that rest in different states both play the morph", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="left" id="left">
  <g data-name="lid eyes.open default" id="l-open"/>
  <g data-name="lid eyes.closed" id="l-closed"/>
</g>
<g data-name="right" id="right">
  <g data-name="lid eyes.closed default" id="r-closed"/>
  <g data-name="lid eyes.open" id="r-open"/>
</g>
</svg>`;
    expect(bindingOf(SIMPLE_BLINK, [{ name: "wink", svg }]).candidates[0]!.variants[0]!.status).toBe("active");
    expect(morphDiagnostics(SIMPLE_BLINK, [{ name: "wink", svg }])).toEqual([]);
  });

  test("a visible folder that draws the group but not every state the morph names skips the variant with a warning", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="left" id="left">
  <g data-name="lid eyes.open default" id="l-open"/>
  <g data-name="lid eyes.closed" id="l-closed"/>
</g>
<g data-name="right" id="right">
  <g data-name="lid eyes.open default" id="r-open"/>
</g>
</svg>`;
    const binding = bindingOf(SIMPLE_BLINK, [{ name: "wink", svg }]);
    expect(binding.candidates[0]!.variants[0]!.status).toBe("skipped");
    const warning = morphDiagnostics(SIMPLE_BLINK, [{ name: "wink", svg }]).find((d) =>
      isReport(d.message, "look-without-morph-state", { look: "wink", image: "wink" }),
    );
    expect(warning).toMatchObject({ line: 0, text: "blink", severity: 2 });
    expect(warning!.message).toEqual(reported("look-without-morph-state", { folder: "right", states: "`eyes.closed`" }));
  });

  test("a hyphenated state is its own state, not a refinement of the word before it", () => {
    const refined = SIMPLE_BLINK.replace('state = "closed"', 'state = "open_wide"');
    const found = morphDiagnostics(refined, [{ name: "bunny", svg: WIDE }]);
    expect(found.find((d) => isReport(d.message, "image-without-morph-state", { image: "bunny", group: "eyes", state: "open_wide" }))).toBeDefined();
    const wideOnly = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="lids eyes.open_wide default" id="wide"/>
<g data-name="lids eyes.closed" id="closed"/>
</svg>`;
    const owl = morphDiagnostics(SIMPLE_BLINK, [{ name: "owl", svg: wideOnly }]);
    expect(owl.find((d) => isReport(d.message, "image-without-morph-state", { image: "owl", group: "eyes", state: "open" }))).toBeDefined();
  });

  test("a state missing from only some images warns for those images only", () => {
    const images = [
      { name: "bunny", svg: WIDE },
      { name: "raffles", svg: NO_CLOSED },
    ];
    const found = morphDiagnostics(SIMPLE_BLINK, images);
    const perImage = found.filter((d) => isUnfit(d.message));
    expect(perImage).toHaveLength(1);
    expect(perImage[0]).toMatchObject({ line: 0, text: "blink" });
    expect(perImage[0]!.message).toEqual(reported("image-without-morph-state", { image: "raffles", group: "eyes", state: "closed" }));
    expect(found.find((d) => isReport(d.message, "state-in-no-image", { group: "eyes" }))).toBeUndefined();
  });

  test("images with none of the morph's groups are not candidates and stay silent", () => {
    const images = [
      { name: "bunny", svg: WIDE },
      { name: "tree", svg: NO_GROUPS },
      { name: "mouth", svg: MOUTH_ONLY },
    ];
    const binding = bindingOf(SIMPLE_BLINK, images);
    expect(binding.candidates.map((c) => c.image)).toEqual(["bunny"]);
    expect(morphDiagnostics(SIMPLE_BLINK, images)).toEqual([]);
  });

  test("every driven group must be present", () => {
    const text = SIMPLE_BLINK.replace(
      '    (50%) {\n      eyes {\n        state = "closed"\n      }\n',
      '    (50%) {\n      eyes {\n        state = "closed"\n      }\n      mouth {\n        state = "closed"\n      }\n',
    );
    const images = [
      { name: "bunny", svg: WIDE },
      { name: "talker", svg: EYES_AND_MOUTH },
    ];
    const binding = bindingOf(text, images);
    expect(binding.candidates.find((c) => c.image === "bunny")).toMatchObject({
      compatible: false,
      missingGroups: ["mouth"],
      variants: [],
    });
    expect(binding.candidates.find((c) => c.image === "talker")?.compatible).toBe(true);
    const found = morphDiagnostics(text, images).filter((d) => isUnfit(d.message));
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toEqual(reported("image-without-morph-group", { image: "bunny", groups: "`mouth`" }));
  });

  test("a first keyframe that leaves a group out binds without a starting state, so the morph gets no reference and plays nowhere", () => {
    const text = `define morph.blink {
  method = "bend"
  keyframes {
    (from) {
      nose {
        translate = "0 0"
      }
    }
    (50%) {
      eyes {
        state = "closed"
      }
    }
    (to) {
      nose {
        translate = "0 0"
      }
    }
  }
}

scene start
  [[bunny:eyes.closed]]
end
`;
    const binding = bindingOf(text, [{ name: "bunny", svg: WIDE }]);
    expect(binding.requirements.start.has("eyes")).toBe(false);
    const closed = binding.candidates[0]!.variants.find((v) => v.name === "bunny:eyes.closed")!;
    expect(closed.status).toBe("active");
    expect(closed.rest).toEqual({ eyes: "closed" });
    const program = compile(text, [{ name: "bunny", svg: WIDE }]);
    expect(program.morphs?.recipes["blink"]).toBeDefined();
    expect(Object.keys(program.morphs?.variants ?? {})).toEqual([]);
  });

  test("candidates are found by group before full compatibility", () => {
    const binding = bindingOf(SIMPLE_BLINK, [{ name: "raffles", svg: NO_CLOSED }]);
    expect(binding.candidates.map((c) => [c.image, c.compatible])).toEqual([["raffles", false]]);
  });
});

describe("block-level artwork coverage", () => {

  test("hypothetical binding selections publish no attribute warnings on the script", () => {
    const text = `${BLINK}
[[bunny:look.left]]
`;
    const svg = PORTRAIT.replace(
      '<g data-name="pupil_left eyes.open" id="pl"/>',
      '<g data-name="pupil_left eyes.open look.left" id="pl"/>',
    );
    const found = diagnosticsOf(text, [{ name: "bunny", svg }]);
    expect(found.filter((d) => isCoded(d.message, "look-with-closed-eyes"))).toEqual([]);
  });
});

describe("transition `depth`", () => {
  const RAISE = (root: string, layers = "", keyframes = '(from) { eyes { state = "open" } }\n    (to) { eyes { state = "closed" } }') => `define morph.m {
  method = "bend"
${root}  layers {
    eyelash_left { fallback = "fade"${layers} }
  }
  keyframes {
    ${keyframes}
  }
}
`;
  const recipeOf = (text: string, name = "m") => JSON.parse(compile(text).morphs!.recipes[name]!);
  const depthErrors = (text: string) => morphDiagnostics(text).filter((d) => d.message.includes("depth"));

  test("`depth = eyes.closed` stays literal text at the root and under a label", () => {
    const struct = structOf(RAISE('  depth = "eyes.closed"\n', ', depth = "rest"'), "m");
    expect(struct.depth).toBe("eyes.closed");
    expect(struct.layers["eyelash_left"].depth).toBe("rest");
    expect(morphDiagnostics(RAISE('  depth = "eyes.closed"\n', ', depth = "rest"'))).toEqual([]);
  });

  test("`rest` is the builtin default and leaves the recipe as it is without the field", () => {
    const program = compile(RAISE(""));
    expect(program.context?.["morph"]?.["m"].depth).toBe("rest");
    const recipe = recipeOf(RAISE(""));
    expect(recipe.depth).toBeUndefined();
    expect(recipe.layers["eyelash_left"]).toEqual({ fallback: "fade" });
  });

  test("the recipe carries the resolved `depth`, so changing it changes the bake key", () => {
    expect(recipeOf(RAISE('  depth = "eyes.closed"\n')).depth).toBe("eyes.closed");
    expect(recipeOf(RAISE("", ', depth = "eyes.closed"')).layers["eyelash_left"]).toEqual({ fallback: "fade", depth: "eyes.closed" });
    const keys = (text: string) => compile(text, [{ name: "bunny", svg: PORTRAIT }]).morphs!.variants;
    const before = JSON.stringify(keys(RAISE("")));
    const after = JSON.stringify(keys(RAISE('  depth = "eyes.closed"\n')));
    expect(before).not.toBe("{}");
    expect(after).not.toBe(before);
  });

  test("a label's and the root's `depth` resolve field by field through `as PARENT`", () => {
    const text = `${RAISE('  depth = "eyes.closed"\n')}
define morph.child as m {
  layers {
    eyelash_left { depth = "rest" }
    pupil_left { method = "match" }
  }
}
`;
    expect(morphDiagnostics(text)).toEqual([]);
    const recipe = recipeOf(text, "child");
    expect(recipe.depth).toBe("eyes.closed");
    expect(recipe.layers["eyelash_left"]).toEqual({ fallback: "fade", depth: "rest" });
    expect(recipe.layers["pupil_left"]).toEqual({ method: "match" });
  });

  test.each([
    ["a value that is neither `rest` nor `group.state`", "2", reported("invalid-depth", { value: '"2"' })],
    ["a bare state", "closed", reported("depth-without-group", { depths: '`depth = "eyes.closed"`' })],
    ["a group the morph does not drive", "mouth.open", reported("depth-of-undriven-group", { group: "mouth" })],
    ["a state the keyframes do not name", "eyes.squint", reported("depth-of-unshown-state", { value: "eyes.squint" })],
  ])("%s is reported at the value", (_, value, message) => {
    for (const text of [RAISE(`  depth = "${value}"\n`), RAISE("", `, depth = "${value}"`)]) {
      const found = depthErrors(text);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ text: `"${value}"`, severity: 1 });
      expect(found[0]!.message).toEqual(message);
    }
  });

  test("`depth` in a keyframe container says where it belongs", () => {
    const inContainer = RAISE("", "", '(from) { eyes { state = "open", depth = "eyes.closed" } }\n    (to) { eyes { state = "closed" } }');
    expect(depthErrors(inContainer)).toEqual([
      expect.objectContaining({ text: "depth", message: reported("misplaced-policy-field", { field: "depth" }) }),
    ]);
  });

  test("an inherited `depth` the child's keyframes no longer show is reported on its `as`", () => {
    const text = `${RAISE('  depth = "eyes.closed"\n')}
define morph.child as m {
  keyframes {
    (from) { eyes { state = "open" } }
    (to) { eyes { state = "squint" } }
  }
}
`;
    const found = depthErrors(text).filter((d) => d.line > 10);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ text: "m", severity: 1 });
    expect(found[0]!.message).toEqual(reported("depth-of-unshown-state-inherited"));
  });

  test("a parent morph's `depth` is checked against its own keyframes where it is written", () => {
    const text = `define morph.base {
  method = "bend"
  depth = "eyes.missing"
  keyframes {
    { offset = 0, eyes { state = "open" } }
    { offset = 1, eyes { state = "closed" } }
  }
}

define morph.child as base {
  fallback = "fade"
}
`;
    const found = depthErrors(text);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ line: 2, text: '"eyes.missing"', severity: 1 });
    expect(found[0]!.message).toEqual(reported("depth-of-unshown-state", { value: "eyes.missing" }));
  });

  test("a parent block's own `depth` problem is reported there, not again on a child that keeps it", () => {
    const text = `${RAISE('  depth = "eyes.squint"\n')}
define morph.child as m {
  fallback = "cut"
}
`;
    const found = depthErrors(text);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ text: '"eyes.squint"' });
  });
});

describe("`paints`", () => {
  const ENTRY = '{ targets { "eyelash_left", "eyelash_right" }, state = "eyes.closed", when = "mask.on", fill = "#c9c9c9", span = "40%" }';
  const KEYFRAMES = '(from) { eyes { state = "open" } }\n    (50%) { eyes { state = "closed" } }\n    (to) { eyes { state = "open" } }';
  const PAINTED = (entries: string[] | null = [ENTRY], keyframes = KEYFRAMES, extra = "") => `define morph.m {
  method = "bend"
${extra}  keyframes {
    ${keyframes}
  }
${entries ? `  paints {\n    ${entries.join("\n    ")}\n  }\n` : ""}}
`;
  const recipeOf = (text: string, name = "m") => JSON.parse(compile(text).morphs!.recipes[name]!);
  const paintErrors = (text: string) => morphDiagnostics(text).filter((d) => d.severity === 1);

  test("the example entry lowers with literal `state`, `when`, `fill` and `stroke` and a parsed `span`", () => {
    const struct = structOf(PAINTED([ENTRY, '{ targets { "lids" }, state = "eyes.closed", stroke = "rgb(201, 201, 201)" }']), "m");
    expect(struct.paints).toEqual([
      { targets: ["eyelash_left", "eyelash_right"], state: "eyes.closed", when: "mask.on", fill: "#c9c9c9", span: "40%" },
      { targets: ["lids"], state: "eyes.closed", stroke: "rgb(201, 201, 201)" },
    ]);
    expect(morphDiagnostics(PAINTED())).toEqual([]);
    const recipe = recipeOf(PAINTED([ENTRY, '{ targets { "lids" }, state = "eyes.closed", stroke = "rgb(201, 201, 201)", span = 0.25 }']));
    expect(recipe.paints).toEqual([
      { targets: ["eyelash_left", "eyelash_right"], state: "eyes.closed", when: "mask.on", span: 0.4, fill: "rgba(201,201,201,1)" },
      { targets: ["lids"], state: "eyes.closed", span: 0.25, stroke: "rgba(201,201,201,1)" },
    ]);
  });

  test("the builtin's `paints = {}` leaves the recipe without the field, and a child inherits its parent's entries", () => {
    const program = compile(PAINTED(null));
    expect(program.context?.["morph"]?.["m"]?.paints).toEqual({});
    expect(recipeOf(PAINTED(null)).paints).toBeUndefined();
    const child = `${PAINTED()}
define morph.child as m {
  fallback = "cut"
}
`;
    expect(morphDiagnostics(child)).toEqual([]);
    expect(recipeOf(child, "child").paints).toEqual(recipeOf(child).paints);
  });

  test("`opacity = 0.4` and `opacity = 40%` give one recipe, alone or beside a colour", () => {
    const decimal = PAINTED(['{ targets { "eyeshadow_left", "eyeshadow_right" }, state = "eyes.closed", opacity = 0.4, span = "40%" }']);
    const percent = PAINTED(['{ targets { "eyeshadow_left", "eyeshadow_right" }, state = "eyes.closed", opacity = "40%", span = "40%" }']);
    expect(morphDiagnostics(decimal)).toEqual([]);
    expect(morphDiagnostics(percent)).toEqual([]);
    expect(recipeOf(decimal).paints).toEqual([{ targets: ["eyeshadow_left", "eyeshadow_right"], state: "eyes.closed", span: 0.4, opacity: 0.4 }]);
    expect(compile(percent).morphs!.recipes["m"]).toBe(compile(decimal).morphs!.recipes["m"]);
    expect(recipeOf(PAINTED(['{ targets { "lids" }, state = "eyes.closed", fill = "red", opacity = 0 }'])).paints).toEqual([
      { targets: ["lids"], state: "eyes.closed", span: 1, fill: "rgba(255,0,0,1)", opacity: 0 },
    ]);
  });

  test("an opacity-only entry written without its braces is told an entry may set `opacity`", () => {
    const found = paintErrors(PAINTED(['targets { "eyeshadow_left" }, state = "eyes.closed", opacity = 0']));
    expect(found.length).toBeGreaterThan(0);
    expect(found.some((d) => isReport(d.message, "invalid-paints"))).toBe(true);
  });

  test("equal colours give one recipe, and changing a colour changes the bake key", () => {
    const spelled = PAINTED([ENTRY.replace("#c9c9c9", "rgb(201 201 201)")]);
    expect(compile(spelled).morphs!.recipes["m"]).toBe(compile(PAINTED()).morphs!.recipes["m"]);
    const keys = (text: string) => JSON.stringify(compile(text).morphs!.variants);
    expect(keys(PAINTED())).not.toBe("{}");
    expect(keys(PAINTED([ENTRY.replace("#c9c9c9", "#c9c9c8")]))).not.toBe(keys(PAINTED()));
  });

  test.each([
    ["an entry that is not a `{ … }` block", '"eyelash_left"', '"eyelash_left"', reported("invalid-paint")],
    ["an unknown field", '{ targets { "eyelash_left" }, state = "eyes.closed", fill = "red", colour = "red" }', "colour", reported("unknown-morph-field", { field: "colour" })],
    ["a field that belongs elsewhere", '{ targets { "eyelash_left" }, state = "eyes.closed", fill = "red", between { "eyelash_left" } }', "between", reported("misplaced-clip-field", { field: "between" })],
    ["missing `targets`", '{ state = "eyes.closed", fill = "red" }', '{ state = "eyes.closed", fill = "red" }', reported("paint-without-targets")],
    ["empty `targets`", '{ targets { }, state = "eyes.closed", fill = "red" }', "targets", reported("invalid-clip-labels", { field: "targets" })],
    ["a missing `state`", '{ targets { "eyelash_left" }, fill = "red" }', '{ targets { "eyelash_left" }, fill = "red" }', reported("paint-without-state")],
    ["a bare `state`", '{ targets { "eyelash_left" }, state = "closed", fill = "red" }', '"closed"', reported("paint-state-without-group")],
    ["an undriven `state`", '{ targets { "eyelash_left" }, state = "mouth.open", fill = "red" }', '"mouth.open"', reported("paint-of-undriven-group", { group: "mouth" })],
    ["an unnamed `state`", '{ targets { "eyelash_left" }, state = "eyes.squint", fill = "red" }', '"eyes.squint"', reported("paint-of-unshown-state", { value: "eyes.squint" })],
    ["the starting state", '{ targets { "eyelash_left" }, state = "eyes.open", fill = "red" }', '"eyes.open"', reported("paint-of-first-state")],
    ["a bare `when`", '{ targets { "eyelash_left" }, state = "eyes.closed", when = "on", fill = "red" }', '"on"', reported("invalid-paint-condition")],
    ["a `when` naming a driven group", '{ targets { "eyelash_left" }, state = "eyes.closed", when = "eyes.open", fill = "red" }', '"eyes.open"', reported("paint-condition-on-driven-group")],
    ["no `fill`, `stroke` or `opacity`", '{ targets { "eyelash_left" }, state = "eyes.closed" }', '{ targets { "eyelash_left" }, state = "eyes.closed" }', reported("paint-without-look")],
    ["an `opacity` over 1", '{ targets { "eyelash_left" }, state = "eyes.closed", opacity = 1.5 }', "1.5", reported("invalid-paint-opacity")],
    ["an `opacity` over 100%", '{ targets { "eyelash_left" }, state = "eyes.closed", opacity = "140%" }', '"140%"', reported("invalid-paint-opacity")],
    ["an unreadable `opacity`", '{ targets { "eyelash_left" }, state = "eyes.closed", opacity = "half" }', '"half"', reported("invalid-paint-opacity")],
    ["a `fill` that does not parse", '{ targets { "eyelash_left" }, state = "eyes.closed", fill = "#c9c9c9z" }', '"#c9c9c9z"', reported("invalid-paint-colour", { field: "fill" })],
    ["a `stroke` that names no colour of its own", '{ targets { "eyelash_left" }, state = "eyes.closed", stroke = "currentColor" }', '"currentColor"', reported("invalid-paint-colour", { field: "stroke" })],
    ["a `span` over 100%", '{ targets { "eyelash_left" }, state = "eyes.closed", fill = "red", span = "140%" }', '"140%"', reported("invalid-paint-span")],
    ["a `span` over 1", '{ targets { "eyelash_left" }, state = "eyes.closed", fill = "red", span = 2 }', "2", reported("invalid-paint-span")],
  ])("%s is reported on its span", (_, entry, text, message) => {
    const found = paintErrors(PAINTED([entry]));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ text, severity: 1 });
    expect(found[0]!.message).toEqual(message);
    if (!isCoded(found[0]!.message, "unknown-morph-field", "misplaced-clip-field")) expect(recipeOf(PAINTED([entry])).paints).toBeUndefined();
  });

  test.each([
    ["a multiline `paints` entry", PAINTED(['{\n      targets { "eyelash_left" }\n      state = "eyes.closed"\n      when = "mask.on"\n      fill: "#c9c9c9"\n      span = "40%"\n    }'])],
    ["a one-line `paints` entry", PAINTED(['{ targets { "eyelash_left" }, state = "eyes.closed", fill: "#c9c9c9" }'])],
    ["`timing`", PAINTED(null, KEYFRAMES, "  timing {\n    duration: 3\n  }\n")],
    ["a keyframe container", PAINTED(null, '(from) { eyes { state: "open" } }\n    (to) { eyes { state = "closed" } }')],
    ["a `layers` label", PAINTED(null, KEYFRAMES, '  layers {\n    creases {\n      fallback: "scale"\n    }\n  }\n')],
  ])("a field set with `:` in %s is reported on its colon alone", (_, text) => {
    expect(diagnosticsOf(text).filter((d) => d.severity === 1)).toEqual([expect.objectContaining({ text: ":", message: coded("colon-in-field") })]);
  });

  test("a label list set with `:` in a clip entry is reported on its colon", () => {
    const text = PAINTED(null, KEYFRAMES, '  clips {\n    {\n      between { "eyelash_left" }\n      targets: "pupil_left"\n    }\n  }\n');
    expect(diagnosticsOf(text).filter((d) => d.severity === 1)).toEqual(expect.arrayContaining([expect.objectContaining({ text: ":", message: coded("colon-in-field") })]));
  });

  test("`paints` that is not a list is reported", () => {
    const found = paintErrors(PAINTED(null, KEYFRAMES, "  paints = 2\n"));
    expect(found).toEqual([expect.objectContaining({ text: "paints", message: reported("invalid-paints") })]);
  });

  test.each([
    ["a keyframe container", (paints: string) => PAINTED([ENTRY], `(from) { eyes { state = "open", ${paints} } }\n    (50%) { eyes { state = "closed" } }\n    (to) { eyes { state = "open" } }`)],
    ["a `layers` label", (paints: string) => PAINTED([ENTRY], KEYFRAMES, `  layers { eyelash_left { ${paints} } }\n`)],
    ["a clip", (paints: string) => PAINTED([ENTRY], KEYFRAMES, `  clips { { between { "eyelash_left" }, targets { "pupil_left" }, ${paints} } }\n`)],
  ])("`paints` inside %s gets the placement message", (_, place) => {
    const found = paintErrors(place(`paints { ${ENTRY} }`));
    expect(found).toEqual([expect.objectContaining({ text: "paints", message: reported("misplaced-root-field", { field: "paints" }) })]);
  });

  test("an inherited entry the child's keyframes no longer show is reported on its `as`", () => {
    const text = `${PAINTED()}
define morph.child as m {
  keyframes {
    (from) { eyes { state = "open" } }
    (to) { eyes { state = "squint" } }
  }
}
`;
    const found = paintErrors(text).filter((d) => d.line > 10);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ text: "m" });
    expect(found[0]!.message).toEqual(reported("paint-of-unshown-state-inherited", { entry: 1 }));
    expect(found[0]!.message).toEqual(reported("paint-of-unshown-state-inherited", { value: "eyes.closed" }));
  });

  test("a parent morph's `paints` entry is checked where the parent writes it", () => {
    const text = `define morph.base {
  method = "bend"
  keyframes {
    { offset = 0, eyes { state = "open" } }
    { offset = 1, eyes { state = "closed" } }
  }
  paints {
    { targets { "eyelash_left" }, state = "eyes.closed", fill = "nocolour" }
  }
}

define morph.child as base {
  fallback = "fade"
}
`;
    const found = paintErrors(text);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ line: 7, text: '"nocolour"' });
    expect(found[0]!.message).toEqual(reported("invalid-paint-colour", { field: "fill" }));
  });

  test.each([
    ["missing `targets`", '{ state = "eyes.closed", fill = "red" }', reported("paint-without-targets")],
    ["empty `targets`", '{ targets {}, state = "eyes.closed", fill = "red" }', reported("invalid-clip-labels", { field: "targets" })],
    ["a bare `state`", '{ targets { "eyelash_left" }, state = "closed", fill = "red" }', reported("paint-state-without-group")],
    ["an unknown field", '{ targets { "eyelash_left" }, state = "eyes.closed", fill = "red", colour = "red" }', reported("unknown-morph-field", { field: "colour" })],
    ["an entry that is not a block", '"eyelash_left"', reported("invalid-paint")],
  ])("a parent morph's entry with %s is reported where the parent writes it", (_, entry, message) => {
    const text = `define morph.base {
  method = "bend"
  keyframes {
    { offset = 0, eyes { state = "open" } }
    { offset = 1, eyes { state = "closed" } }
  }
  paints {
    ${entry}
  }
}

define morph.child as base {
  fallback = "fade"
}
`;
    const found = paintErrors(text);
    expect(found).toEqual([expect.objectContaining({ line: 7, message: message })]);
  });
});

describe("`partner`", () => {
  const CLIPS = '  clips {\n    { between { "eyelash_left" }, targets { "eyeball_white_left", "eyeball_shadow_left", "pupil_left" } }\n  }\n';
  const PARTNERED = (layers: string, root = "", clips = CLIPS) => `define morph.m {
  method = "bend"
${root}  layers {
    ${layers}
  }
  keyframes {
    (from) { eyes { state = "open" } }
    (50%) { eyes { state = "closed" } }
    (to) { eyes { state = "open" } }
  }
${clips}}
`;
  const recipeOf = (text: string, name = "m") => JSON.parse(compile(text).morphs!.recipes[name]!);
  const partnerIssues = (text: string) => morphDiagnostics(text).filter((d) => d.message.includes("partner") || isReport(d.message, "layer-in-no-image"));

  test("one label, a `= { … }` list and a `{ … }` block lower to the same recipe, the label as a one-label list", () => {
    const scalar = PARTNERED('eyeball_shadow_left { partner = "eyelash_left" }');
    const listed = PARTNERED('eyeball_shadow_left { partner = { "eyelash_left" } }');
    const block = PARTNERED('eyeball_shadow_left {\n      partner {\n        "eyelash_left"\n      }\n    }');
    for (const text of [scalar, listed, block]) {
      expect(morphDiagnostics(text)).toEqual([]);
      expect(recipeOf(text).layers["eyeball_shadow_left"]).toEqual({ partner: ["eyelash_left"] });
    }
    expect(structOf(scalar, "m").layers["eyeball_shadow_left"].partner).toBe("eyelash_left");
    expect(structOf(listed, "m").layers["eyeball_shadow_left"].partner).toEqual(["eyelash_left"]);
  });

  test("a list keeps its written order, which is its priority", () => {
    const text = PARTNERED('eyeball_shadow_right { partner = { "eyeball_shadow_right", "eyelash_right", "eyelash_left" } }');
    expect(morphDiagnostics(text)).toEqual([]);
    expect(recipeOf(text).layers["eyeball_shadow_right"]).toEqual({ partner: ["eyeball_shadow_right", "eyelash_right", "eyelash_left"] });
  });

  test("a morph without `partner` keeps the recipe text it has without the field", () => {
    const text = PARTNERED('creases { fallback = "scale" }');
    expect(compile(text).morphs!.recipes["m"]).toBe(
      '{"name":"m","blend":"morph","method":"bend","fallback":"fade","layers":{"creases":{"fallback":"scale"}},"keyframes":[{"offset":0,"states":{"eyes":"open"}},{"offset":0.5,"states":{"eyes":"closed"}},{"offset":1,"states":{"eyes":"open"}}],"clips":[{"between":["eyelash_left"],"targets":["eyeball_white_left","eyeball_shadow_left","pupil_left"]}]}',
    );
  });

  test("adding a partner changes the bake key", () => {
    const keys = (text: string) => JSON.stringify(compile(text).morphs!.variants);
    expect(keys(PARTNERED('creases { fallback = "scale" }'))).not.toBe("{}");
    expect(keys(PARTNERED('creases { fallback = "scale" }\n    eyeball_shadow_left { partner = "eyelash_left" }'))).not.toBe(keys(PARTNERED('creases { fallback = "scale" }')));
  });

  test("a child morph inherits `partner` from its parent, field by field with the label's other fields", () => {
    const text = `${PARTNERED('eyeball_shadow_left { partner = { "eyeball_shadow_left", "eyelash_left" } }')}
define morph.child as m {
  layers {
    eyeball_shadow_left { fallback = "cut" }
  }
}
`;
    expect(morphDiagnostics(text)).toEqual([]);
    expect(recipeOf(text, "child").layers["eyeball_shadow_left"]).toEqual({ fallback: "cut", partner: ["eyeball_shadow_left", "eyelash_left"] });
  });

  test("a child morph inherits `partner` from its parent", () => {
    const text = `define morph.base {
  method = "bend"
  keyframes {
    { offset = 0, eyes { state = "open" } }
    { offset = 1, eyes { state = "closed" } }
  }
  layers {
    eyeball_shadow_left { partner { "eyeball_shadow_left", "eyelash_left" } }
  }
}

define morph.child as base {
  fallback = "cut"
}
`;
    expect(morphDiagnostics(text)).toEqual([]);
    expect(recipeOf(text, "child").layers["eyeball_shadow_left"]).toEqual({ partner: ["eyeball_shadow_left", "eyelash_left"] });
  });

  test.each([
    ["`partner` at the morph root", PARTNERED('creases { fallback = "scale" }', '  partner = "eyelash_left"\n'), "partner", reported("misplaced-layer-field", { field: "partner" })],
    [
      "`partner` in a clip entry",
      PARTNERED('creases { fallback = "scale" }', "", '  clips {\n    { between { "eyelash_left" }, targets { "pupil_left" }, partner = "eyelash_left" }\n  }\n'),
      "partner",
      reported("misplaced-layer-field", { field: "partner" }),
    ],
    ["a value that is not a label", PARTNERED('eyeball_shadow_left { partner { eyelash_left = 2 } }'), "partner", reported("invalid-partner")],
    ["a list item that is not a label", PARTNERED('eyeball_shadow_left { partner { "eyelash_left", { "eyelash_right" } } }'), '{ "eyelash_right" }', reported("invalid-partner")],
    ["an empty list", PARTNERED('eyeball_shadow_left { partner { } }'), "partner", reported("empty-partner")],
    ["`partner` on a clip's `between` label", PARTNERED('eyelash_left { partner = "eyeball_shadow_left" }'), "partner", reported("partner-of-aperture-edge", { label: "eyelash_left" })],
  ])("%s is an error on its span", (_, text, span, message) => {
    const found = morphDiagnostics(text).filter((d) => d.severity === 1);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ text: span });
    expect(found[0]!.message).toEqual(message);
  });

  test("a child whose clip makes an inherited partner's label an aperture edge is reported on its `as`, and loses the partner", () => {
    const text = `${PARTNERED('eyelash_left { partner = "eyeball_shadow_left" }', "", "")}
define morph.child as m {
  clips {
    { between { "eyelash_left" }, targets { "pupil_left" } }
  }
}
`;
    const found = morphDiagnostics(text).filter((d) => d.severity === 1);
    expect(found).toEqual([
      expect.objectContaining({ text: "m", message: reported("partner-of-aperture-edge-inherited", { label: "eyelash_left" }) }),
    ]);
    expect(found[0]!.line).toBeGreaterThan(10);
    expect(recipeOf(text, "child").layers["eyelash_left"]).toBeUndefined();
  });

  test("a parent's own partner on its aperture edge is reported once, where it is written", () => {
    const text = `${PARTNERED('eyelash_left { partner = "eyeball_shadow_left" }')}
define morph.child as m {
  fallback = "cut"
}
`;
    const found = morphDiagnostics(text).filter((d) => d.severity === 1);
    expect(found).toEqual([expect.objectContaining({ text: "partner", message: reported("partner-of-aperture-edge") })]);
    expect(found[0]!.line).toBeLessThan(10);
  });

  test("a rejected value leaves `partner` out of the recipe", () => {
    expect(recipeOf(PARTNERED('eyeball_shadow_left { partner { eyelash_left = 2 } }')).layers["eyeball_shadow_left"]).toBeUndefined();
    expect(recipeOf(PARTNERED('eyelash_left { partner = "eyeball_shadow_left" }')).layers["eyelash_left"]).toBeUndefined();
  });

  test.each([
    ["a list that names only the label itself", 'eyeball_shadow_left { partner = "eyeball_shadow_left" }', '"eyeball_shadow_left"', reported("partner-with-itself", { label: "eyeball_shadow_left" })],
    ["a label listed twice", 'eyeball_shadow_left { partner = { "eyelash_left", "eyeball_shadow_left", "eyelash_left" } }', '"eyelash_left"', reported("repeated-partner", { label: "eyelash_left" })],
    ["a label no candidate image has", 'eyeball_shadow_left { partner = { "eyeball_shadow_left", "eyelash_middle" } }', '"eyelash_middle"', reported("layer-in-no-image", { label: "eyelash_middle" })],
  ])("%s is a warning on its span", (_, layers, span, message) => {
    const found = partnerIssues(PARTNERED(layers));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ text: span, severity: 2 });
    expect(found[0]!.message).toEqual(message);
  });

  test("the duplicate is warned on its second mention, and a self-only list leaves `partner` out of the recipe", () => {
    const layers = 'eyeball_shadow_left { partner = { "eyelash_left", "eyeball_shadow_left", "eyelash_left" } }';
    const duplicate = partnerIssues(PARTNERED(layers));
    expect(duplicate).toHaveLength(1);
    expect(duplicate[0]!.character).toBe(4 + layers.lastIndexOf('"eyelash_left"'));
    expect(recipeOf(PARTNERED('eyeball_shadow_left { partner = { "eyelash_left", "eyeball_shadow_left", "eyelash_left" } }')).layers["eyeball_shadow_left"]).toEqual({
      partner: ["eyelash_left", "eyeball_shadow_left"],
    });
    expect(recipeOf(PARTNERED('eyeball_shadow_left { partner = "eyeball_shadow_left" }')).layers["eyeball_shadow_left"]).toBeUndefined();
  });

  test("a parent morph's invalid `partner` is reported where the parent writes it", () => {
    const text = `define morph.base {
  method = "bend"
  keyframes {
    { offset = 0, eyes { state = "open" } }
    { offset = 1, eyes { state = "closed" } }
  }
  layers {
    eyeball_shadow_left { partner {} }
  }
}

define morph.child as base {
  fallback = "cut"
}
`;
    const found = morphDiagnostics(text).filter((d) => d.severity === 1);
    expect(found).toEqual([expect.objectContaining({ line: 7, text: "partner", message: reported("empty-partner") })]);
  });
});

describe("a clip entry's `spread`", () => {
  const CLIPPED = (spread = "", extra = "", keyframes = '(from) { eyes { state = "open" } }\n    (50%) { eyes { state = "closed" } }\n    (to) { eyes { state = "open" } }') => `define morph.m {
  method = "bend"
${extra}  keyframes {
    ${keyframes}
  }
  clips {
    { between { "eyelash_left" }, targets { "eyeball_white_left", "pupil_left" }${spread} }
  }
}
`;
  const recipeText = (text: string, name = "m") => compile(text).morphs!.recipes[name]!;
  const errors = (text: string) => morphDiagnostics(text).filter((d) => d.severity === 1);

  test("an entry without `spread` and one with `spread = 1px` give the same recipe, with no `spread` in it", () => {
    expect(errors(CLIPPED())).toEqual([]);
    expect(errors(CLIPPED(', spread = "1px"'))).toEqual([]);
    expect(recipeText(CLIPPED(', spread = "1px"'))).toBe(recipeText(CLIPPED()));
    expect(JSON.parse(recipeText(CLIPPED())).clips).toEqual([{ between: ["eyelash_left"], targets: ["eyeball_white_left", "pupil_left"] }]);
  });

  test.each([
    ["2px", 2],
    ["0.5px", 0.5],
    ["0", 0],
    ["-1px", -1],
  ])("`spread = %s` lowers to %s pixels", (value, pixels) => {
    const text = CLIPPED(`, spread = ${/^-?[0-9.]+$/.test(value) ? value : `"${value}"`}`);
    expect(errors(text)).toEqual([]);
    expect(JSON.parse(recipeText(text)).clips[0].spread).toBe(pixels);
    expect(parseMorphRecipe(recipeText(text))).toEqual(JSON.parse(recipeText(text)));
  });

  test.each(["2", "1em", "wide", "1e999px"])("`spread = %s` is reported on its value", (value) => {
    const found = errors(CLIPPED(`, spread = "${value}"`));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ text: `"${value}"`, severity: 1 });
    expect(found[0]!.message).toEqual(reported("invalid-spread"));
  });

  test.each([
    ["a keyframe container", CLIPPED("", "", '(from) { eyes { state = "open", spread = "1px" } }\n    (50%) { eyes { state = "closed" } }\n    (to) { eyes { state = "open" } }')],
    [
      "a `paints` entry",
      CLIPPED().replace(/\n}\n$/, '\n  paints {\n    { targets { "eyelash_left" }, state = "eyes.closed", fill = "red", spread = "1px" }\n  }\n}\n'),
    ],
  ])("`spread` in %s names its three places", (_where, text) => {
    const all = errors(text);
    const found = all.filter((d) => d.text === "spread");
    expect(found, JSON.stringify(all.map((d) => [d.text, d.message]))).toHaveLength(1);
    expect(found[0]!.message).toEqual(reported("misplaced-spread-field"));
  });

  test("a child morph inherits its parent's clip entry with its `spread`", () => {
    const text = `${CLIPPED(', spread = "-0.5px"')}
define morph.child as m {
  fallback = "cut"
}
`;
    expect(errors(text)).toEqual([]);
    expect(JSON.parse(recipeText(text, "child")).clips).toEqual(JSON.parse(recipeText(text)).clips);
    expect(JSON.parse(recipeText(text, "child")).clips[0].spread).toBe(-0.5);
  });
});
describe("a drawing's `spread`", () => {
  const SPREAD = (root = "", layer = "", clip = "") => `define morph.m {
  method = "bend"
${root}  layers {
    eyeball_shadow_left { partner = "eyelash_left"${layer} }
  }
  keyframes {
    (from) { eyes { state = "open" } }
    (50%) { eyes { state = "closed" } }
    (to) { eyes { state = "open" } }
  }
  clips {
    { between { "eyelash_left" }, targets { "eyeball_white_left", "pupil_left" }${clip} }
  }
}
`;
  const recipeText = (text: string, name = "m") => compile(text).morphs!.recipes[name]!;
  const errors = (text: string) => morphDiagnostics(text).filter((d) => d.severity === 1);

  test("a morph without `spread` and one with `spread = 0` at the root and under a label keep the same recipe, with no `spread` in it", () => {
    expect(errors(SPREAD())).toEqual([]);
    const zero = SPREAD("  spread = 0\n", ', spread = 0');
    expect(errors(zero)).toEqual([]);
    expect(recipeText(zero)).toBe(recipeText(SPREAD()));
    expect(recipeText(SPREAD())).not.toContain("spread");
  });

  test.each([
    ["2px", 2],
    ["0.5px", 0.5],
    ["-1px", -1],
  ])("`spread = %s` lowers to %s pixels at the root and under a label", (value, pixels) => {
    const root = SPREAD(`  spread = "${value}"\n`);
    expect(errors(root)).toEqual([]);
    expect(JSON.parse(recipeText(root)).spread).toBe(pixels);
    expect(parseMorphRecipe(recipeText(root))).toEqual(JSON.parse(recipeText(root)));
    const layer = SPREAD("", `, spread = "${value}"`);
    expect(errors(layer)).toEqual([]);
    expect(JSON.parse(recipeText(layer)).layers["eyeball_shadow_left"].spread).toBe(pixels);
    expect(JSON.parse(recipeText(layer))).not.toHaveProperty("spread");
    expect(parseMorphRecipe(recipeText(layer))).toEqual(JSON.parse(recipeText(layer)));
  });

  test("a label's `spread = 0` is kept where a root `spread` would otherwise apply to it", () => {
    const text = SPREAD('  spread = "-1px"\n', ', spread = 0');
    expect(errors(text)).toEqual([]);
    const recipe = JSON.parse(recipeText(text));
    expect(recipe.spread).toBe(-1);
    expect(recipe.layers["eyeball_shadow_left"].spread).toBe(0);
    expect(parseMorphRecipe(recipeText(text))).toEqual(recipe);
  });

  test.each(["2", "1em", "wide", "1e999px"])("`spread = %s` is reported on its value at the root and under a label", (value) => {
    for (const text of [SPREAD(`  spread = "${value}"\n`), SPREAD("", `, spread = "${value}"`)]) {
      const found = errors(text);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ text: `"${value}"`, severity: 1 });
      expect(found[0]!.message).toEqual(reported("invalid-spread"));
    }
  });

  test("a label written as a value names `spread` among the fields a label takes", () => {
    const text = SPREAD().replace('    eyeball_shadow_left { partner = "eyelash_left" }', '    eyeball_shadow_left = "-1px"');
    expect(text).toContain('eyeball_shadow_left = "-1px"');
    const found = errors(text);
    expect(found).toEqual([expect.objectContaining({ line: 3 })]);
    expect(found[0]!.message).toEqual(
      reported("bare-value-in-layers", { label: "eyeball_shadow_left", container: "eyeball_shadow_left" }),
    );
  });

  test("a root `spread` leaves every clip entry's recipe unchanged", () => {
    const plain = JSON.parse(recipeText(SPREAD()));
    const spread = JSON.parse(recipeText(SPREAD('  spread = "-1px"\n')));
    expect(spread.clips).toEqual(plain.clips);
    const clipped = JSON.parse(recipeText(SPREAD('  spread = "-1px"\n', "", ', spread = "2px"')));
    expect(clipped.clips).toEqual([{ between: ["eyelash_left"], targets: ["eyeball_white_left", "pupil_left"], spread: 2 }]);
  });

  test("a child morph inherits its parent's root and label `spread`", () => {
    const text = `${SPREAD('  spread = "0.5px"\n', ', spread = "-1px"')}
define morph.child as m {
  fallback = "cut"
}
`;
    expect(errors(text)).toEqual([]);
    const child = JSON.parse(recipeText(text, "child"));
    expect(child.spread).toBe(0.5);
    expect(child.layers["eyeball_shadow_left"].spread).toBe(-1);
  });
});
