import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { isMorphReport } from "./morphReports";
import { reportText, reported } from "../reportText";

const URI = "file:///main.sd";

const PORTRAIT = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="face.happy:default" id="happy">
  <g data-name="eyelash_left:eyes.open:default" id="la"/>
  <g data-name="eyelash_left:eyes.closed" id="lc"/>
  <g data-name="lips:mouth.closed:default" id="mc"/>
  <g data-name="lips:mouth.open" id="mo"/>
  <g data-name="lips:mouth.teeth" id="mt"/>
</g>
</svg>`;

const TALK = `define morph.talk {
  blend = "cut"

  keyframes {
    (0%)      { mouth { state = "mouth.teeth" } }
    (33.333%) { mouth { state = "mouth.open" } }
    (66.667%) { mouth { state = "mouth.teeth" } }
    (100%)    { mouth { state = "mouth.closed" } }
  }

  timing {
    trigger = "speech"
    duration = 0.35
    easing = "linear"
    iteration_delay_min = 0.10
    iteration_delay_max = 0.233333
  }

  replay {
    from = "0%"
    to = "66.667%"
    chance = "50%"
  }
}
`;

const BLINK = `define morph.blink {
  method = "bend"
  unless = "eyes.closed"

  keyframes {
    (0%)      { eyes { state = "open" } }
    (33.333%) { eyes { state = "closed" } }
    (100%)    { eyes { state = "open" } }
  }

  timing {
    duration = 0.25
    easing = "steps(3)"
    iterations = "infinite"
    iteration_delay_min = 2
    iteration_delay_max = 6
  }

  replay {
    chance = "12%"
    delay_min = 0.17
    delay_max = 0.35
  }
}
`;

const withStart = (text: string) => `${text}${text.endsWith("\n") ? "" : "\n"}scene start\nend\n`;

function compile(text: string, portrait = PORTRAIT) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: withStart(text), version: 1, languageId: "sparkdown" },
      { uri: "file:///bunny.svg", type: "image", name: "bunny", ext: "svg", data: portrait },
    ],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

interface Found {
  message: string;
  severity: number | undefined;
  text: string;
}

function morphDiagnostics(text: string): Found[] {
  const program = compile(text);
  const lines = withStart(text).split("\n");
  return (program.diagnostics?.[URI] ?? [])
    .filter((d) => isMorphReport(d))
    .map((d) => {
      const { start, end } = d.range;
      return {
        message: reportText(d),
        severity: d.severity,
        text: start.line === end.line ? lines[start.line]!.slice(start.character, end.character) : lines[start.line]!.slice(start.character),
      };
    });
}

describe("the morph replay block (#2580)", () => {
  test("the talk and blink examples report nothing", () => {
    expect(morphDiagnostics(TALK)).toEqual([]);
    expect(morphDiagnostics(BLINK)).toEqual([]);
  });
});

const withReplay = (block: string, timing = "") =>
  TALK.replace(/  replay \{[\s\S]*?\n  \}\n/, block).replace("    easing = \"linear\"\n", `    easing = \"linear\"\n${timing}`);

const reportsIn = (text: string) => morphDiagnostics(text).map((d) => ({ text: d.text, message: d.message, severity: d.severity }));

describe("the replay block's checks (#2580)", () => {
  test("`replay` written as a value is reported at the value", () => {
    expect(reportsIn(withReplay("  replay = \"50%\"\n"))).toEqual([
      { text: "\"50%\"", message: reported("invalid-replay"), severity: 1 },
    ]);
  });

  test("a block with no chance is reported on the block", () => {
    expect(reportsIn(withReplay("  replay {\n    to = \"50%\"\n  }\n"))).toEqual([
      { text: "replay", message: reported("replay-block-without-chance"), severity: 1 },
    ]);
  });

  test.each([
    ["chance", "\"150%\"", reported("invalid-replay-position", { field: "chance", example: "50%" })],
    ["chance", "\"fast\"", reported("invalid-replay-position", { field: "chance", example: "50%" })],
    ["from", "\"-5%\"", reported("invalid-replay-position", { field: "from", example: "0%" })],
    ["to", "2", reported("invalid-replay-position", { field: "to", example: "66.667%" })],
    ["count", "0", reported("invalid-replay-count", { count_max: 1000 })],
    ["count", "1.5", reported("invalid-replay-count", { count_max: 1000 })],
    ["count", "1001", reported("invalid-replay-count", { count_max: 1000 })],
    ["count", "100000000", reported("invalid-replay-count", { count_max: 1000 })],
    ["count", "99999999999999", reported("invalid-replay-count", { count_max: 1000 })],
  ])("`%s = %s` is reported at the value", (field, value, message) => {
    const block = `  replay {\n    ${field === "chance" ? "" : "chance = \"50%\"\n    "}${field} = ${value}\n  }\n`;
    expect(reportsIn(withReplay(block))).toEqual([{ text: value, message, severity: 1 }]);
  });

  test.each(["1", "1000"])("`count = %s` is accepted", (value) => {
    expect(reportsIn(withReplay(`  replay {\n    chance = \"100%\"\n    count = ${value}\n  }\n`))).toEqual([]);
  });

  test("a `from` at or past its `to` is reported on `to`", () => {
    expect(reportsIn(withReplay("  replay {\n    from = \"50%\"\n    to = \"40%\"\n    chance = \"50%\"\n  }\n"))).toEqual([
      {
        text: "\"40%\"",
        message: reported("reversed-replay", { from: '"50%"', to: '"40%"' }),
        severity: 1,
      },
    ]);
  });

  test("the pause bounds are numbers of seconds, written together, the longest at least the shortest", () => {
    const block = (fields: string) => `  replay {\n    chance = \"50%\"\n${fields}  }\n`;
    expect(reportsIn(withReplay(block("    delay_min = -1\n    delay_max = 1\n")))).toEqual([
      { text: "-1", message: reported("negative-time", { field: "delay_min" }), severity: 1 },
    ]);
    expect(reportsIn(withReplay(block("    delay_min = \"170ms\"\n    delay_max = 1\n")))).toEqual([
      { text: "\"170ms\"", message: reported("timing-value-as-text", { field: "delay_min", seconds: 0.17 }), severity: 1 },
    ]);
    expect(reportsIn(withReplay(block("    delay_min = 0.17\n")))).toEqual([
      { text: "0.17", message: reported("unpaired-replay-delay", { field: "delay_min", field_missing: "delay_max" }), severity: 1 },
    ]);
    expect(reportsIn(withReplay(block("    delay_min = 0.35\n    delay_max = 0.17\n")))).toEqual([
      { text: "0.17", message: reported("reversed-replay-delay", { delay_max: 0.17, delay_min: 0.35 }), severity: 1 },
    ]);
  });

  test("an unknown field in the block, and a replay field written elsewhere, are told where they belong", () => {
    expect(reportsIn(withReplay("  replay {\n    chance = \"50%\"\n    duration = 1\n    weight = 2\n  }\n"))).toEqual([
      { text: "duration", message: reported("misplaced-timing-field", { field: "duration" }), severity: 1 },
      { text: "weight", message: reported("unknown-morph-field", { field: "weight" }), severity: 1 },
    ]);
    expect(reportsIn(withReplay("  replay {\n    chance = \"50%\"\n  }\n", "    chance = \"50%\"\n"))).toEqual([
      { text: "chance", message: reported("misplaced-replay-field", { field: "chance" }), severity: 1 },
    ]);
  });

  test.each([
    ["start", "start"],
    ["end", '["end"]'],
  ])("`%s` in the block is an unknown field", (field, key) => {
    expect(reportsIn(withReplay(`  replay {\n    chance = \"50%\"\n    ${key} = \"50%\"\n  }\n`))).toEqual([
      { text: key, message: reported("unknown-morph-field", { field }), severity: 1 },
    ]);
  });

  test("a curve whose early peak falls far short of `to` is not taken to reach it, so no zero-time warning", () => {
    const text = withReplay("  replay {\n    from = \"20%\"\n    to = \"80%\"\n    chance = \"50%\"\n  }\n").replace(
      "easing = \"linear\"",
      "easing = \"cubic-bezier(0.3333333333333333, 1, 0.6666666666666666, -100000000000000)\"",
    );
    expect(reportsIn(text)).toEqual([]);
  });

  test("a stretch that takes no time under the easing is a warning on the block", () => {
    const text = withReplay("  replay {\n    from = \"40%\"\n    to = \"60%\"\n    chance = \"50%\"\n  }\n").replace("easing = \"linear\"", "easing = \"steps(3)\"");
    expect(reportsIn(text)).toEqual([
      {
        text: "replay",
        message:
          reported("replay-within-one-step", { easing: "steps(3)" }),
        severity: 2,
      },
    ]);
  });
});

describe("an inherited replay (#2580)", () => {
  const CHILD = `${TALK}\ndefine morph.quiet as talk {\n  default = true\n  replay {\n    chance = "0%"\n  }\n}\n`;

  test("a child's block overrides its parent's field by field", () => {
    const program = compile(CHILD);
    expect(program.context?.["morph"]?.["quiet"]?.replay).toEqual({ from: "0%", to: "66.667%", chance: "0%" });
    expect(morphDiagnostics(CHILD)).toEqual([]);
  });

  test("an invalid inherited value is reported where the child names its parent", () => {
    const text = `${TALK.replace("chance = \"50%\"", "chance = \"50%\"\n    count = 0")}\ndefine morph.quiet as talk {\n  default = true\n  replay {\n    chance = "25%"\n  }\n}\n`;
    expect(reportsIn(text)).toEqual([
      { text: "0", message: reported("invalid-replay-count", { count_max: 1000 }), severity: 1 },
      { text: "talk", message: reported("invalid-replay-count-inherited", { count_max: 1000 }), severity: 1 },
    ]);
  });
});

describe("replay is not part of a morph's recipe (#2580)", () => {
  const BUNNY = `${TALK}\nimage bunny_talk = bunny\n`;
  const LABELLED = PORTRAIT.replace(/data-name="[^"]*"/g, (name) => name.replace(/:/g, " "));
  const recipesOf = (text: string) => {
    const program = compile(text, LABELLED);
    return { recipes: program.morphs?.recipes, variants: JSON.stringify(program.morphs?.variants) };
  };

  test("adding a replay, and editing one, leaves the recipes and every reference key as they were", () => {
    const written = recipesOf(BUNNY);
    expect(written.variants).toContain('"morphs":["talk"]');
    expect(written.recipes?.["talk"]).toBeDefined();
    expect(recipesOf(BUNNY.replace(/  replay \{[\s\S]*?\n  \}\n/, ""))).toEqual(written);
    expect(recipesOf(BUNNY.replace("chance = \"50%\"", "chance = \"25%\"\n    count = 2"))).toEqual(written);
  });
});
