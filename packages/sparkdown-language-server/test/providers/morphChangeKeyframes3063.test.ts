import { buildSVGAttributeVocabulary } from "@impower/sparkdown/src/attributes";
import { describe, expect, test } from "vitest";
import { completeAt } from "./braceCompletionHarness";
import { complete } from "./completionHarness";

const BOX = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="rim.dialogue default"><path data-name="edge" d="M0,0 L100,0 L100,50Z"/></g>
<g data-name="rim.action"><path data-name="edge" d="M0,0 L100,10 L100,40Z"/></g>
<g data-name="header.off default"><path data-name="wedge" d="M0,0 L10,0 L5,0Z"/></g>
<g data-name="header.on"><path data-name="wedge" d="M0,0 L10,0 L5,-10Z"/></g>
</svg>`;

const program = {
  context: {
    morph: { $default: {} },
    image: {
      box: { $type: "image", $name: "box", uri: "file:///box.svg", attribute_vocabulary: buildSVGAttributeVocabulary(BOX) },
    },
  },
} as any;

const CHANGE = (body: string) => `define morph.rim_in {
  method = "match"
  keyframes {
${body}
  }
  timing {
    trigger = "change"
    duration = 0.04
  }
}
`;

const labelsAt = (source: string) => completeAt(source, program).map((item) => String(item.label));

describe("completion in a change morph's keyframes (#3063)", () => {
  test("offers `from` and `to`, then the groups and states the project's pictures draw", () => {
    expect(labelsAt(CHANGE("    |"))).toEqual(["from", "to"]);
    const groups = labelsAt(CHANGE("    (from) { rim { state = \"dialogue\" } }\n    (to) {\n      |\n    }"));
    expect(groups).toEqual(expect.arrayContaining(["rim", "header"]));
    expect(groups).not.toContain("offset");
    expect(labelsAt(CHANGE("    (to) {\n      rim {\n        |\n      }\n    }"))).toEqual(["state"]);
    expect(labelsAt(CHANGE("    (to) {\n      rim {\n        state = \"|\"\n      }\n    }"))).toEqual(["dialogue", "action"]);
    expect(labelsAt(CHANGE("    (to) {\n      header { state = \"|\" }\n    }"))).toEqual(["off", "on"]);
  });

  test("offers no `offset` in an unpositioned entry of a change morph's keyframes, which another trigger offers", () => {
    expect(labelsAt(CHANGE("    {\n      |\n    }"))).not.toContain("offset");
    expect(labelsAt(CHANGE("    { | }"))).not.toContain("offset");
    const appear = CHANGE("    {\n      |\n    }").replace('trigger = "change"', 'trigger = "appear"');
    expect(labelsAt(appear)).toContain("offset");
  });

  test("offers the groups of every picture once a pose names a group on another, since each group plays on its own", () => {
    const split = (only: string) =>
      BOX.split("\n")
        .filter((line) => !line.includes("data-name=\"") || line.includes(`${only}.`))
        .join("\n");
    const twoPictures = {
      context: {
        morph: { $default: {} },
        image: {
          rimmed: { $type: "image", $name: "rimmed", uri: "file:///rimmed.svg", attribute_vocabulary: buildSVGAttributeVocabulary(split("rim")) },
          headed: { $type: "image", $name: "headed", uri: "file:///headed.svg", attribute_vocabulary: buildSVGAttributeVocabulary(split("header")) },
        },
      },
    } as any;
    const labels = (source: string) => completeAt(source, twoPictures).map((item) => String(item.label));
    expect(labels(CHANGE("    (from) { rim { state = \"dialogue\" } }\n    (to) {\n      |\n    }"))).toEqual(expect.arrayContaining(["rim", "header"]));
    const states = completeAt(CHANGE("    (from) { rim { state = \"dialogue\" } }\n    (to) {\n      header { state = \"|\" }\n    }"), twoPictures);
    expect(states.map((item) => [String(item.label), item.labelDetails?.description])).toEqual([
      ["off", "all images with header"],
      ["on", "all images with header"],
    ]);
  });

  test("offers no group named `offset` in a pose, where a keyframe's `offset` is its position", () => {
    const withOffset = {
      context: {
        morph: { $default: {} },
        image: {
          box: {
            $type: "image",
            $name: "box",
            uri: "file:///box.svg",
            attribute_vocabulary: buildSVGAttributeVocabulary(BOX.replaceAll("header.", "offset.")),
          },
        },
      },
    } as any;
    const labels = completeAt(CHANGE("    (to) {\n      |\n    }"), withOffset).map((item) => String(item.label));
    expect(labels).toContain("rim");
    expect(labels).not.toContain("offset");
  });

  test("a morph with no trigger of its own takes it from the parent it names now, not from its last compile", () => {
    const compiled = {
      context: {
        ...program.context,
        morph: {
          $default: {},
          base: { $type: "morph", $name: "base", timing: { trigger: "change" } },
          ordinary: { $type: "morph", $name: "ordinary", timing: { trigger: "appear" } },
          shift: { $type: "morph", $name: "shift", timing: { trigger: "change" } },
        },
      },
    } as any;
    const child = (parent: string) => `define morph.shift as ${parent} {\n  keyframes {\n    (to) {\n      |\n    }\n  }\n}\n`;
    const labels = (source: string) => completeAt(source, compiled).map((item) => String(item.label));
    expect(labels(child("base"))).toContain("rim");
    expect(labels(child("base"))).not.toContain("edge");
    expect(labels(child("ordinary"))).toContain("edge");
  });

  test("a parent's trigger comes from its current text, then from the built-in definitions, never from a stale compile", () => {
    const stale = {
      context: {
        ...program.context,
        morph: {
          $default: {},
          base: { $type: "morph", $name: "base", timing: { trigger: "change" } },
          root: { $type: "morph", $name: "root", timing: { trigger: "change" } },
          shift: { $type: "morph", $name: "shift", timing: { trigger: "change" } },
        },
      },
    } as any;
    const config = { definitions: { builtins: { morph: { preset: { $type: "morph", $name: "preset", timing: { trigger: "change" } } } } } };
    const child = (parent: string) => `define morph.shift as ${parent} {\n  keyframes {\n    (to) {\n      @0\n    }\n  }\n}\n`;
    const parent = (name: string, trigger: string, extendsName?: string) =>
      `define morph.${name}${extendsName ? ` as ${extendsName}` : ""} {\n${trigger ? `  timing {\n    trigger = "${trigger}"\n  }\n` : ""}}\n\n`;
    const offersEdge = (source: string) => complete(source, { program: stale, config }).labels.includes("edge");
    expect(offersEdge(parent("base", "change") + child("base"))).toBe(false);
    expect(offersEdge(parent("base", "appear") + child("base"))).toBe(true);
    expect(offersEdge(parent("renamed", "change") + child("base"))).toBe(true);
    expect(offersEdge(parent("root", "appear") + parent("base", "", "root") + child("base"))).toBe(true);
    expect(offersEdge(parent("root", "change") + parent("base", "", "root") + child("base"))).toBe(false);
    expect(offersEdge(child("preset"))).toBe(false);
    expect(offersEdge(child("missing"))).toBe(true);
  });

  test("a later `timing` block replaces an earlier one's trigger, as the compiler does", () => {
    const config = { definitions: { builtins: { morph: {} } } };
    const twoTimings = (name: string) => `define morph.${name} {\n  timing {\n    trigger = "change"\n  }\n  timing {\n    duration = 0.08\n  }\n`;
    const offersEdge = (source: string) => complete(source, { program, config }).labels.includes("edge");
    expect(offersEdge(`${twoTimings("base")}}\n\ndefine morph.shift as base {\n  keyframes {\n    (to) {\n      @0\n    }\n  }\n}\n`)).toBe(true);
    expect(offersEdge(`${twoTimings("shift")}  keyframes {\n    (to) {\n      @0\n    }\n  }\n}\n`)).toBe(true);
  });

  test("reads the trigger the timing block assigns, not a comment that mentions one", () => {
    const commented = CHANGE("    (to) {\n      rim {\n        |\n      }\n    }").replace('trigger = "change"', 'trigger = "appear" -- trigger = "change"');
    expect(labelsAt(commented)).toContain("translate");
  });

  test("offers no layer labels and no movement, which a change morph's keyframes refuse", () => {
    const groups = labelsAt(CHANGE("    (to) {\n      |\n    }"));
    expect(groups).not.toContain("edge");
    expect(groups).not.toContain("wedge");
    const fields = labelsAt(CHANGE("    (to) {\n      rim {\n        |\n      }\n    }"));
    expect(fields).not.toContain("translate");
    expect(fields).not.toContain("opacity");
  });

  test("a morph with another trigger keeps its layer labels and movement", () => {
    const appear = (body: string) => CHANGE(body).replace('trigger = "change"', 'trigger = "appear"');
    expect(labelsAt(appear("    (to) {\n      |\n    }"))).toEqual(expect.arrayContaining(["rim", "edge"]));
    expect(labelsAt(appear("    (to) {\n      rim {\n        |\n      }\n    }"))).toContain("translate");
  });
});
