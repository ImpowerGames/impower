import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { bindMorph, morphImages, type MorphBindingWork, type MorphLook } from "../../src/compiler/morph/bindMorph";

const URI = "file:///main.sd";

const EYES = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="lids eyes.open default" id="open"/>
<g data-name="lids eyes.closed" id="closed"/>
</svg>`;

const BLINK = `morph blink {
  method = bend
  keyframes {
    from {
      eyes {
        state = open
      }
    }
    to {
      eyes {
        state = closed
      }
    }
  }
}
scene start
end
`;

function compile() {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: BLINK, version: 1, languageId: "sparkdown" },
      { uri: "file:///bunny.svg", type: "image", name: "bunny", ext: "svg", data: EYES },
    ],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

describe("the morph binding memo", () => {
  test("a binding whose looks fill the memo to its limit reuses every entry on the next bind", () => {
    const context = compile().context!;
    const morph = context["morph"]!["blink"]!;
    const images = morphImages(context);
    const bunny = images.find((image) => image.name === "bunny")!;
    const looks: MorphLook[] = Array.from({ length: 4094 }, (_, i) => ({
      name: `look_${i}`,
      image: bunny.struct,
      selection: { eyes: i % 2 === 0 ? "open" : "closed", [`extra_${i}`]: "on" },
    }));
    const bind = () => {
      const work: MorphBindingWork = { evaluated: 0, reused: 0 };
      bindMorph(context, morph, [bunny], { looks: () => looks, work });
      return work;
    };
    const first = bind();
    expect(first.evaluated + first.reused).toBe(4096);
    expect(bind()).toEqual({ evaluated: 0, reused: 4096 });
  });
});
