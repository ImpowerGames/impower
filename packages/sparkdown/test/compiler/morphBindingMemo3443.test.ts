import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { bindLook, morphImages, morphRequirements, requirementsKey, selectionKey } from "../../src/compiler/morph/bindMorph";

const URI = "file:///main.sd";

const EYES = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="lids eyes.open default" id="open"/>
<g data-name="lids eyes.closed" id="closed"/>
</svg>`;

const BLINK = `define morph.blink {
  method = "bend"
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
scene start
end
`;

function compile() {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    skipValidation: true,
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: BLINK, version: 1, languageId: "sparkdown" },
      { uri: "file:///bunny.svg", type: "image", name: "bunny", ext: "svg", data: EYES },
    ],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

describe("the morph binding memo", () => {
  test("looks that fill the memo to its limit are all reused on the next bind", () => {
    const context = compile().context!;
    const requirements = morphRequirements(context["morph"]!["blink"]!);
    const key = requirementsKey(requirements);
    const { vocabulary } = morphImages(context).find((image) => image.name === "bunny")!;
    const looks = [
      {},
      ...Array.from({ length: 4095 }, (_, i) => ({ eyes: i % 2 === 0 ? "open" : "closed", [`extra_${i}`]: "on" })),
    ].map((selection) => ({ selection, key: selectionKey(selection) }));
    const bind = () => looks.map((look) => bindLook(vocabulary, look, requirements, key));
    const first = bind();
    const second = bind();
    expect(second.filter((outcome, i) => outcome !== first[i])).toEqual([]);
    expect(new Set(first).size).toBe(4096);
  });
});
