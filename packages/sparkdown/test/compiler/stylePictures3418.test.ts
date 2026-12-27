import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { collectStylePictures } from "../../src/compiler/syntax/styleSyntax";

const URI = "file:///main.sd";

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
<g data-name="shape.dialogue default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z"/></g>
<g data-name="shape.action"><path data-name="rim" d="M10,10 L90,10 L90,90 L10,90Z"/></g>
<g data-name="header.on"><path data-name="wedge" d="M0,0 L10,0 L5,5Z"/></g>
</svg>`;

const BOXED = `replace layout textbox {
  frame {
    box { image }
    slot { dialogue | action }
  }
}
`;

function stylesOf(written: string): Record<string, unknown> {
  const text = `${BOXED}
${written}
scene start
  Hello.
end
`;
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
      { uri: "file:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX },
    ],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program.context?.["style"] as Record<string, unknown>;
}

describe("the pictures each style subject's `image` values name (#3418)", () => {
  test("lists a style's own picture and the picture of each condition and state block, leaving out `none`", () => {
    const styles = stylesOf(`define style.box {
  image = "ui_box"
  (@showing(action)) { image = "ui_box:shape.action" }
  (@hovered) { image = "ui_box:header.on" }
  (@screen_size(small)) { image = "none" }
}
`);
    expect(collectStylePictures(styles)).toEqual({ box: ["ui_box", "ui_box:header.on", "ui_box:shape.action"] });
  });

  test("files a nested selector's pictures under the subject the selector reaches", () => {
    const styles = stylesOf(`define style.frame {
  (box.left) {
    (@showing(hud)) { image = "ui_box:shape.action" }
  }
  (box.right) { image = "ui_box" }
}
`);
    expect(collectStylePictures(styles)).toEqual({ "frame box.left": ["ui_box:shape.action"], "frame box.right": ["ui_box"] });
  });

  test("reads a quoted picture and spacing around its option separators as the player does", () => {
    expect(collectStylePictures({ box: { image: '"ui_box : shape.action"', "@showing(hud)": { image: "'ui_box'" } } })).toEqual({
      box: ["ui_box", "ui_box:shape.action"],
    });
  });

  test("lists nothing for no styles", () => {
    expect(collectStylePictures(undefined)).toEqual({});
  });
});
