import { buildSVGAttributeVocabulary } from "@impower/sparkdown/src/attributes";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { MORPH_FIELD_DOCS } from "@impower/sparkdown/src/compiler/morph/morphSchema";
import { describe, expect, test } from "vitest";
import {
  accept,
  bracesBalanced,
  completeAt,
  insertedText,
  insideBraces,
} from "./braceCompletionHarness";
import { compileProject } from "./completionHarness";
import { getHover } from "../../src/utils/providers/getHover";

const BUNNY = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="eyelash-left eyes.open default" id="la"/>
<g data-name="eyelash-left eyes.closed" id="lc"/>
<g data-name="pupil-left eyes.open" id="pl"/>
<g data-name="creases" id="cr"/>
</svg>`;

const RAFFLES = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="lids eyes.open default" id="open"/>
<g data-name="lids eyes.squint" id="squint"/>
<g data-name="lips mouth.open default" id="mouth"/>
</svg>`;

const TREE = `<svg xmlns="http://www.w3.org/2000/svg"><g data-name="leaves season.summer default" id="leaves"/></svg>`;

const image = (name: string, svg: string) => ({
  $type: "image",
  $name: name,
  uri: `file:///${name}.svg`,
  attribute_vocabulary: buildSVGAttributeVocabulary(svg),
});

const program = {
  context: {
    morph: { $default: {} },
    image: {
      bunny: image("bunny", BUNNY),
      raffles: image("raffles", RAFFLES),
      tree: image("tree", TREE),
    },
  },
} as any;

const labelsAt = (source: string, trigger?: string) =>
  completeAt(source, program, trigger).map((item) => String(item.label));

const itemAt = (source: string, label: string) => {
  const item = completeAt(source, program).find((i) => i.label === label);
  expect(item, `${label} offered`).toBeDefined();
  return item!;
};

const expectBlockInserted = (source: string, label: string, key = label) => {
  const item = itemAt(source, label);
  expect(insertedText(item)).toBe(`${key} {  }`);
  const { text, cursor } = accept(source, item);
  expect(bracesBalanced(text), text).toBe(true);
  expect(insideBraces(text, cursor), text).toBe(true);
  expect(text.slice(0, cursor).endsWith(`${key} { `), text).toBe(true);
};

const KEYFRAMES = (body: string) => `define morph.blink {
  method = "bend"
  keyframes {
${body}
  }
}
`;

describe("morph completion in brace bodies", () => {
  test("root fields in a body written with blocks insert blocks", () => {
    const source = `define morph.blink {
  layers { creases { fallback = "scale" } }
  |
}
`;
    const labels = labelsAt(source);
    expect(labels).toEqual(
      expect.arrayContaining(["blend", "method", "fallback", "depth", "layers", "keyframes", "timing", "clips"]),
    );
    expect(labels).not.toContain("duration");
    for (const container of ["layers", "keyframes", "timing", "clips"]) {
      expectBlockInserted(source, container);
    }
    expect(insertedText(itemAt(source, "method"))).toBe("method = ");
  });

  test("timing fields and values", () => {
    const fields = [
      "trigger",
      "sync",
      "duration",
      "delay",
      "easing",
      "frame_rate",
      "iterations",
      "direction",
      "iteration_delay_min",
      "iteration_delay_max",
    ];
    expect(
      labelsAt(`define morph.blink {
  timing {
    |
  }
}
`),
    ).toEqual(fields);
    expect(
      labelsAt(`define morph.blink {
  timing { | }
}
`),
    ).toEqual(fields);
    expect(
      labelsAt(`define morph.blink {
  timing { duration = 1, | }
}
`),
    ).toEqual(fields);
    expect(
      labelsAt(`define morph.blink {
  timing { duration = 1, | }
}
`),
    ).toEqual(fields);
    expect(
      labelsAt(`define morph.blink {
  timing {
    easing = "|"
  }
}
`),
    ).toEqual(expect.arrayContaining(["ease-out", "linear", "steps()", "cubic-bezier()"]));
    expect(
      labelsAt(`define morph.blink {
  timing { iterations = "|" }
}
`),
    ).toEqual(["infinite"]);
    expect(
      labelsAt(`define morph.talk {
  timing { sync = "|" }
}
`),
    ).toEqual(["none", "beep"]);
  });

  test("`trigger` offers `appear`, `speech` and `change`, each documented with what it does", () => {
    const source = `define morph.talk {
  timing {
    trigger = "|"
  }
}
`;
    expect(labelsAt(source)).toEqual(["appear", "speech", "change"]);
    expect(labelsAt(`define morph.talk {
  timing { trigger = "sp|" }
}
`)).toEqual(expect.arrayContaining(["speech"]));
    for (const label of ["appear", "speech", "change"]) {
      const doc = (itemAt(source, label).documentation as any)?.value as string;
      expect(doc).toContain("`\"appear\"` (default) plays it on its own schedule from the moment its portrait appears");
      expect(doc).toContain("`\"speech\"` marks it as a speech morph, which never plays on its own schedule: in the preview, in play and in its still it shows its rest");
      expect(doc).toContain("`\"change\"` plays it once when the options chosen for a portrait already on screen change, from the drawing on screen to the drawing the new options choose");
    }
    const field = itemAt(`define morph.talk {
  timing {
    |
  }
}
`, "trigger");
    expect(insertedText(field)).toBe("trigger = ");
    expect((field.documentation as any)?.value).toContain("What starts the morph");
  });

  test("policy values and fields under a hyphenated label", () => {
    expect(
      labelsAt(`define morph.blink {
  layers {
    (eyelash-left) {
      fallback = "|"
    }
  }
}
`),
    ).toEqual(["fade", "cut", "scale"]);
    expect(
      labelsAt(`define morph.blink {
  layers { (eyelash-left) { fallback = "|" } }
}
`),
    ).toEqual(["fade", "cut", "scale"]);
    expect(
      labelsAt(`define morph.blink {
  layers {
    (eyelash-left) {
      |
    }
  }
}
`),
    ).toEqual(["blend", "method", "fallback", "depth", "spread", "partner"]);
  });

  test("`partner` under a label offers the candidate artwork's labels in its value", () => {
    const keyframes = '  keyframes {\n    (from) { eyes { state = "open" } }\n  }\n';
    for (const value of ['partner = "|"', 'partner = { "eye|" }', 'partner { "eye|" }', 'partner {\n        "pupil-left"\n        "eye|"\n      }']) {
      const labels = labelsAt(`define morph.blink {
  layers {
    (pupil-left) {
      ${value}
    }
  }
${keyframes}}
`);
      expect(labels, value).toEqual(expect.arrayContaining(["eyelash-left", "pupil-left", "creases"]));
      expect(labels, value).not.toContain("leaves");
    }
    const item = itemAt(`define morph.blink {
  layers { (pupil-left) { partner = "|" } }
${keyframes}}
`, "eyelash-left");
    expect(insertedText(item)).toBe("eyelash-left");
    expect(itemAt(`define morph.blink {
  layers { (pupil-left) { | } }
}
`, "partner").documentation).toEqual(expect.objectContaining({ value: expect.stringContaining("priority order") }));
  });

  test("a `=` typed without a space gets one before the value", () => {
    const [item] = completeAt(
      `define morph.blink {
  layers { (eyelash-left) { method =| } }
}
`,
      program,
      "=",
    );
    expect((item!.textEdit as any).newText).toBe(' "match"');
  });

  test("layer labels under `layers` come from the candidate artwork and insert blocks", () => {
    const source = `define morph.blink {
  layers {
    eye|
  }
  keyframes {
    (from) {
      eyes { state = "open" }
    }
  }
}
`;
    const labels = labelsAt(source);
    expect(labels).toEqual(expect.arrayContaining(["eyelash-left", "pupil-left", "creases", "lids"]));
    expect(labels).not.toContain("leaves");
    expectBlockInserted(source, "eyelash-left", "(eyelash-left)");
  });

  test("states after `state =`, with partial coverage", () => {
    const items = completeAt(
      KEYFRAMES(`    (from) {
      eyes { state = "|" }
    }`),
      program,
    );
    const byLabel = Object.fromEntries(items.map((item) => [item.label, item.detail]));
    expect(Object.keys(byLabel).sort()).toEqual(["closed", "open", "squint"]);
    expect(byLabel["open"]).toBe("eyes state in every candidate image");
    expect(byLabel["closed"]).toBe("eyes state in 1 of 2 candidate images: bunny");
    expect(byLabel["squint"]).toBe("eyes state in 1 of 2 candidate images: raffles");
  });

  test("states after a group prefix replace only the text after the dot", () => {
    const line = '      eyes { state = "eyes.cl';
    const items = completeAt(
      KEYFRAMES(`    {
${line}|" }
    }`),
      program,
    );
    const closed = items.find((item) => item.label === "closed")!;
    expect((closed.textEdit as any).newText).toBe("closed");
    expect((closed.textEdit as any).range.start.character).toBe(
      line.length - "cl".length,
    );
  });

  test("keyframe positions, containers and container fields", () => {
    const positions = KEYFRAMES("    |");
    expect(labelsAt(positions)).toEqual(["from", "to"]);
    expectBlockInserted(positions, "from", "(from)");
    expectBlockInserted(positions, "to", "(to)");
    const containersSource = KEYFRAMES(`    (from) {
      eyes { state = "open" }
    }
    (to) {
      |
    }`);
    const containers = labelsAt(containersSource);
    expect(containers).toEqual(expect.arrayContaining(["eyes", "mouth", "eyelash-left", "creases"]));
    expect(containers).not.toContain("season");
    expect(containers).not.toContain("offset");
    expectBlockInserted(containersSource, "eyes");
    expectBlockInserted(containersSource, "creases");
    expect(labelsAt(KEYFRAMES("    {\n      |\n    }"))).toContain("offset");
    expect(labelsAt(KEYFRAMES("    { | }"))).toContain("offset");
    expect(
      labelsAt(
        KEYFRAMES(`    (from) {
      creases {
        |
      }
    }`),
      ),
    ).toEqual(["state", "translate", "rotate", "scale", "transform", "transform_origin", "opacity"]);
  });

  test("clip fields and labels in nested lists", () => {
    const fieldsSource = `define morph.blink {
  clips {
    {
      |
    }
  }
}
`;
    expect(labelsAt(fieldsSource)).toEqual(["between", "targets", "spread"]);
    expectBlockInserted(fieldsSource, "between");
    const spread = itemAt(fieldsSource, "spread");
    expect(insertedText(spread)).toBe("spread = ");
    expect(spread.documentation).toEqual(expect.objectContaining({ value: expect.stringContaining("How far this clip's opening reaches past its outline") }));
    const labels = labelsAt(`define morph.blink {
  keyframes {
    (from) {
      eyes { state = "open" }
    }
  }
  clips {
    { between { "eyelash-left" }, targets { "pup|" } }
  }
}
`);
    expect(labels).toEqual(expect.arrayContaining(["pupil-left", "eyelash-left"]));
  });

  test("a child that inherits its keyframes completes from its parent's candidate images", () => {
    const inherited = {
      context: {
        ...program.context,
        morph: {
          $default: {},
          base: {
            $type: "morph",
            $name: "base",
            keyframes: [{ eyes: { state: "open" } }, { eyes: { state: "closed" } }],
          },
          child: { $type: "morph", $name: "child", $extends: "base" },
        },
      },
    };
    const labels = completeAt(
      `define morph.child as base {
  layers {
    |
  }
}
`,
      inherited,
    ).map((item) => String(item.label));
    expect(labels).toEqual(expect.arrayContaining(["eyelash-left", "lids"]));
    expect(labels).not.toContain("leaves");
  });

  test("a `;` or brace inside a quoted value starts no new entry", () => {
    expect(
      labelsAt(`define morph.blink {
  timing { easing = "custom; dur|" }
}
`),
    ).not.toContain("duration");
  });

  test("a single quote in a value is text, so the entry after its `;` completes", () => {
    for (const value of ["don't", "'tis", "ease-'", "ease[", "[data[a]"]) {
      expect(
        labelsAt(`morph blink {
  timing { easing = ${value}; dur| }
}
`),
        value,
      ).toContain("duration");
    }
  });

  test("a `=` typed without a space after a `;` still gets one", () => {
    const [item] = completeAt(
      `define morph.blink {
  layers { (eyelash-left) { blend = "morph", method =| } }
}
`,
      program,
      "=",
    );
    expect((item!.textEdit as any).newText).toBe(' "match"');
  });

  test("a state written in a block drives its group's candidates", () => {
    const labels = labelsAt(`define morph.blink {
  layers {
    |
  }
  keyframes {
    (from) { mouth { state = "open" } }
  }
}
`);
    expect(labels).toEqual(expect.arrayContaining(["lids", "lips"]));
    expect(labels).not.toContain("creases");
  });

  test("`depth` after `=` offers `rest` and each `group.state` the keyframes name", () => {
    const raise = (layer: string, root = "") => `define morph.blink {
  method = "bend"
${root}  layers { (eyelash-left) { ${layer} } }
  keyframes {
    (from) { eyes { state = "open" } }
    (50%) { eyes { state = "eyes.closed" } }
    (to) { eyes { state = "open" } }
  }
}
`;
    expect(labelsAt(raise('depth = "|"'))).toEqual(["rest", "eyes.open", "eyes.closed"]);
    expect(labelsAt(raise("", '  depth = "|"\n'))).toEqual(["rest", "eyes.open", "eyes.closed"]);
    const items = completeAt(raise('depth = "eyes.cl|"'), program);
    expect(items.map((i) => i.label)).toEqual(["open", "closed"]);
    expect(insertedText(items[1]!)).toBe("closed");
    const item = itemAt(raise('depth = "|"'), "eyes.closed");
    expect(item.documentation).toMatchObject({ value: expect.stringContaining("stacking") });
  });

  test("`depth` values come from the keyframes that apply: the block's own, else the nearest ancestor's", () => {
    const morph = (name: string, states: string[] | null, parent?: string) => ({
      $type: "morph",
      $name: name,
      ...(parent ? { $extends: parent } : {}),
      ...(states ? { keyframes: states.map((state) => ({ eyes: { state } })) } : {}),
    });
    const chain = {
      context: {
        ...program.context,
        morph: {
          $default: {},
          base: morph("base", ["open", "closed"]),
          middle: morph("middle", ["open", "squint"], "base"),
          child: morph("child", null, "middle"),
        },
      },
    };
    const depthAt = (source: string) => completeAt(source, chain).map((item) => String(item.label));
    expect(
      depthAt(`define morph.child as middle {
  depth = "|"
  keyframes {
    (from) { eyes { state = "open" } }
    (to) { eyes { state = "half" } }
  }
}
`),
    ).toEqual(["rest", "eyes.open", "eyes.half"]);
    const parents = `define morph.base {
  keyframes {
    { offset = 0, eyes { state = "open" } }
    { offset = 1, eyes { state = "closed" } }
  }
}
define morph.middle as base {
  keyframes {
    { offset = 0, arm { state = "down" } }
    { offset = 1, arm { state = "raised" } }
  }
}
define morph.child as middle {
  method = "match"
  depth = "|"
}
`;
    const compiled = compileProject(parents.replace("|", "rest"));
    expect(compiled.context?.["morph"]?.["middle"]).toBeDefined();
    expect(completeAt(parents, compiled).map((item) => String(item.label))).toEqual([
      "rest",
      "arm.down",
      "arm.raised",
    ]);
    expect(
      depthAt(`define morph.child as middle {
  depth = "|"
  keyframes {
    (from) { brow { translate = "0 0" } }
    (to) { brow { translate = "0 1" } }
  }
}
`),
    ).toEqual(["rest"]);
    expect(
      depthAt(`define morph.child as middle {
  layers { (eyelash-left) { depth = "|" } }
}
`),
    ).toEqual(["rest", "eyes.open", "eyes.squint"]);
  }, 60_000);
});

describe("`paints` completion", () => {
  const MASKED = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="eyelash-left eyes.open default" id="la"/>
<g data-name="eyelash-left eyes.closed" id="lc"/>
<g data-name="darkness mask.on" id="dk"/>
<g data-name="face.plain default" id="fp"/>
<g data-name="face.masked" id="fm"/>
</svg>`;
  const masked = {
    context: { morph: { $default: {} }, image: { masked: image("masked", MASKED), tree: image("tree", TREE) } },
  } as any;
  const PAINTED = (entry: string, root = "") => `define morph.blink {
  method = "bend"
  keyframes {
    (from) { eyes { state = "open" } }
    (50%) { eyes { state = "closed" } }
    (to) { eyes { state = "open" } }
  }
${root}  paints {
    { ${entry} }
  }
}
`;
  const at = (source: string) => completeAt(source, masked);
  const labels = (source: string) => at(source).map((item) => String(item.label));

  test("`paints` is offered at the root and inserts a block", () => {
    const source = `define morph.blink {
  |
}
`;
    expect(labelsAt(source)).toContain("paints");
    expectBlockInserted(source, "paints");
  });

  test("an entry offers its fields, and `targets` inserts a block", () => {
    expect(labels(PAINTED("|"))).toEqual(["targets", "state", "when", "fill", "stroke", "opacity", "span"]);
    expect(labels(PAINTED('fill = "red", |'))).toEqual(["targets", "state", "when", "fill", "stroke", "opacity", "span"]);
    const item = at(PAINTED("|")).find((i) => i.label === "targets")!;
    expect(insertedText(item)).toBe("targets {  }");
    expect(insertedText(at(PAINTED("|")).find((i) => i.label === "fill")!)).toBe("fill = ");
  });

  test("`targets` offers the candidate artwork's labels", () => {
    const found = labels(PAINTED('targets { "|" }'));
    expect(found).toEqual(expect.arrayContaining(["eyelash-left", "darkness"]));
    expect(found).not.toContain("leaves");
  });

  test("`state =` offers the keyframes' `group.state` poses other than the one the first keyframe starts each group from", () => {
    const compiled = compileProject(PAINTED('targets { "eyelash-left" }, state = "eyes.closed", fill = "red"'));
    const stateAt = (source: string) => completeAt(source, compiled);
    expect(stateAt(PAINTED('state = "|"')).map((i) => String(i.label))).toEqual(["eyes.closed"]);
    const items = stateAt(PAINTED('state = "eyes.cl|"'));
    expect(items.map((i) => i.label)).toEqual(["closed"]);
    expect(insertedText(items[0]!)).toBe("closed");
    const omitted = (entry: string) => `define morph.blink {
  method = "bend"
  keyframes {
    (from) { mouth { state = "open" } }
    (50%) { eyes { state = "closed" } }
    (to) { eyes { state = "open" }, mouth { state = "closed" } }
  }
  paints {
    { ${entry} }
  }
}
`;
    const late = compileProject(omitted('targets { "eyelash-left" }, state = "eyes.closed", fill = "red"'));
    expect(completeAt(omitted('state = "|"'), late).map((i) => String(i.label))).toEqual(["mouth.closed", "eyes.closed", "eyes.open"]);
  }, 60_000);

  test("`when =` offers the states of groups the morph does not drive, from the candidate artwork", () => {
    expect(labels(PAINTED('when = "|"'))).toEqual(["mask.on", "mask.off", "face.plain", "face.masked"]);
    const items = at(PAINTED('when = "mask.|"'));
    expect(items.map((i) => i.label)).toEqual(["on", "off"]);
    expect(insertedText(items[0]!)).toBe("on");
  });

  test("each field's documentation comes with it", () => {
    const docOf = (source: string, label: string) => (at(source).find((i) => i.label === label)?.documentation as any)?.value as string;
    expect(docOf(`define morph.blink {
  |
}
`, "paints")).toContain("Colours and opacities that layers take at one pose");
    expect(docOf(PAINTED("|"), "targets")).toContain("whose drawings this entry paints");
    expect(docOf(PAINTED("|"), "state")).toContain("The pose the colour belongs to");
    expect(docOf(PAINTED("|"), "when")).toContain("does not drive");
    expect(docOf(PAINTED("|"), "fill")).toContain("fill colour");
    expect(docOf(PAINTED("|"), "stroke")).toContain("stroke colour");
    expect(docOf(PAINTED("|"), "opacity")).toContain("The opacity the drawings take at the pose");
    expect(docOf(PAINTED("|"), "span")).toContain("Default `\"100%\"`");
    expect(docOf(PAINTED('state = "|"'), "eyes.closed")).toContain("The pose the colour belongs to");
    expect(docOf(PAINTED('when = "|"'), "mask.on")).toContain("does not drive");
  });
});

describe("a drawing's `spread` in brace bodies", () => {
  test("`spread` is offered at the root and under a label with the drawing text, and inside a clip entry with the clip text", () => {
    const root = `define morph.blink {
  |
}
`;
    const label = `define morph.blink {
  layers {
    (eyeball-shadow-left) { | }
  }
}
`;
    for (const source of [root, label]) {
      const spread = itemAt(source, "spread");
      expect(insertedText(spread)).toBe("spread = ");
      expect(spread.documentation).toEqual(expect.objectContaining({ value: expect.stringContaining("Grows (positive) or shrinks (negative) the outline of drawings") }));
    }
    const clip = itemAt(`define morph.blink {
  clips {
    { | }
  }
}
`, "spread");
    expect(clip.documentation).toEqual(expect.objectContaining({ value: expect.stringContaining("How far this clip's opening reaches past its outline") }));
  });
});

describe("the replay block in completions and hover (#2580)", () => {
  test("replay is offered at the morph root as a block, and its six fields inside it", () => {
    expectBlockInserted(`define morph.blink {\n  timing { duration = 0.25 }\n  |\n}\n`, "replay");
    expect(labelsAt(`define morph.blink {\n  replay {\n    |\n  }\n}\n`)).toEqual(["from", "to", "chance", "count", "delay_min", "delay_max"]);
    expect(labelsAt(`define morph.blink {\n  replay { chance = "50%", | }\n}\n`)).toEqual(["from", "to", "chance", "count", "delay_min", "delay_max"]);
    expect(itemAt(`define morph.blink {\n  replay {\n    |\n  }\n}\n`, "chance").documentation).toEqual(
      expect.objectContaining({ value: expect.stringContaining("How likely each replay is") }),
    );
  });

  test("hovering a replay field shows its text", async () => {
    const text = `define morph.blink {\n  replay {\n    from = "0%"\n    to = "66.667%"\n    chance = "50%"\n    count = 2\n    delay_min = 0.17\n    delay_max = 0.35\n  }\n}\n`;
    const uri = "file:///replay2580.sd";
    const documents = new SparkdownDocumentRegistry(["references"]);
    documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
    const document = documents.get(uri)!;
    const hover = async (needle: string) => {
      const found = await getHover(document, documents.tree(uri), documents.annotations(uri), undefined, undefined, document.positionAt(text.indexOf(needle) + 1));
      return found ? { value: (found.contents as { value: string }).value, marked: document.getText(found.range) } : null;
    };
    expect(await hover("replay")).toEqual({ value: MORPH_FIELD_DOCS["replay"], marked: "replay" });
    for (const field of ["from", "to", "chance", "count", "delay_min", "delay_max"]) {
      expect(await hover(`${field} =`), field).toEqual({ value: MORPH_FIELD_DOCS[`replay.${field}`], marked: field });
    }
  });
});

describe("replay entries in completions and hover (#2581)", () => {
  const FIELDS = ["from", "to", "chance", "count", "delay_min", "delay_max"];

  test("the six fields are offered inside an entry, on its own lines or on one line", () => {
    expect(labelsAt(`define morph.talk {\n  replay {\n    { from = "0%", to = "40%", chance = "50%" }\n    {\n      |\n    }\n  }\n}\n`)).toEqual(FIELDS);
    expect(labelsAt(`define morph.talk {\n  replay {\n    { chance = "50%", | }\n  }\n}\n`)).toEqual(FIELDS);
    expect(itemAt(`define morph.talk {\n  replay {\n    { | }\n  }\n}\n`, "to").documentation).toEqual(
      expect.objectContaining({ value: MORPH_FIELD_DOCS["replay.to"] }),
    );
  });

  test("hovering a field inside an entry shows its text", async () => {
    const text = `define morph.talk {\n  replay {\n    { from = "0%", to = "40%", chance = "50%" }\n    {\n      count = 2\n      delay_min = 0.17\n      delay_max = 0.35\n    }\n  }\n}\n`;
    const uri = "file:///replay2581.sd";
    const documents = new SparkdownDocumentRegistry(["references"]);
    documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
    const document = documents.get(uri)!;
    const hover = async (needle: string) => {
      const found = await getHover(document, documents.tree(uri), documents.annotations(uri), undefined, undefined, document.positionAt(text.indexOf(needle) + 1));
      return found ? { value: (found.contents as { value: string }).value, marked: document.getText(found.range) } : null;
    };
    for (const field of FIELDS) {
      expect(await hover(`${field} =`), field).toEqual({ value: MORPH_FIELD_DOCS[`replay.${field}`], marked: field });
    }
  });
});
