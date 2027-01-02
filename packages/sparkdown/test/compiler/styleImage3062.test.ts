import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, isCoded, reportText } from "../reportText";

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

function compile(written: string) {
  const text = written.includes("scene start") ? written : `${written}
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
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  const lines = text.split("\n");
  return {
    program,
    diagnostics: (program.diagnostics?.[URI] ?? []).map((d) => {
      const { start, end } = d.range;
      return {
        message: reportText(d),
        text: start.line === end.line ? lines[start.line]!.slice(start.character, end.character) : lines[start.line]!.slice(start.character),
      };
    }),
  };
}

describe("a style's `image` property (#3062)", () => {
  test("compiles with no diagnostic as a style's own property, under conditions and states, in a nested selector and inline", () => {
    const { diagnostics, program } = compile(`${BOXED}
layout menu {
  confirm #image=ui_box:header.on { image }
}

define style.box {
  image = "ui_box"
  (@showing(action)) { image = "ui_box:shape.action" }
  (@hovered) { image = "ui_box:header.on" }
  (@screen_size(small)) { image = "none" }
}

override style.textbox {
  (>> frame) {
    (box) { image = "ui_box:shape.action:header.on" }
  }
}
`);
    expect(diagnostics).toEqual([]);
    expect(program.context?.["style"]?.["box"]).toMatchObject({
      image: "ui_box",
      "@showing(action)": { image: "ui_box:shape.action" },
      "@hovered": { image: "ui_box:header.on" },
    });
  });

  test("gives each value written with options a named look", () => {
    const { program } = compile(`${BOXED}
layout menu {
  confirm #image=ui_box:header.on { image }
}

define style.box {
  image = "ui_box"
  (@showing(action)) { image = "ui_box : shape.action" }
  (@hovered) { image = "ui_box:shape.action:header.on" }
}
`);
    const looks = program.context?.["filteredimage"] ?? {};
    for (const name of ["ui_box:header.on", "ui_box:shape.action", "ui_box:shape.action:header.on"]) {
      expect(looks[name], name).toMatchObject({ image: { $name: "ui_box" }, attributes: name.split(":").slice(1) });
    }
  });

  test("lists the conditions each style's `image` blocks test", () => {
    const { program } = compile(`${BOXED}
define style.box {
  image = "ui_box"
  (@showing(action)) { image = "ui_box:shape.action" }
  (@variant(whisper) @hovered) { image = "ui_box:header.on" }
  (@speaker(mia)) { opacity = 0.5 }
}

override style.textbox {
  (@showing(display)) {
    (>> frame) {
      (box) { image = "none" }
    }
  }
}

define style.span {
  opacity = 0.5
}
`);
    expect(program.styleImages).toEqual({
      box: { showing: ["action"], variant: ["whisper"], always: true },
      "textbox frame box": { showing: ["display"] },
    });
  });

  test("lists each subject's own conditions, so a sibling's condition is not its own", () => {
    const { program } = compile(`replace layout textbox {
  frame {
    box { image }
    tray { image }
    slot { dialogue | action }
  }
}

override style.textbox {
  (>> frame) {
    (box) {
      image = "ui_box"
    }
    (tray) { image = "ui_box" }
  }
  (@showing(hud)) {
    (>> frame) {
      (box) {
        image = "ui_box:shape.action"
      }
    }
  }
}
`);
    expect(program.styleImages).toEqual({ "textbox frame box": { showing: ["hud"], always: true }, "textbox frame tray": { always: true } });
  });

  test("gives each arm of a grouped selector only its own conditions", () => {
    const { program } = compile(`replace layout textbox {
  frame {
    box { image }
    tray { image }
    slot { dialogue | action }
  }
}

override style.textbox {
  (@showing(hud) >> frame > box, @showing(menu) >> frame > tray) { image = "ui_box" }
  (>> frame) {
    (@hovered) {
      (box, tray) { image = "ui_box:shape.action" }
    }
  }
}
`);
    expect(program.styleImages).toEqual({
      "textbox frame > box": { showing: ["hud"] },
      "textbox frame > tray": { showing: ["menu"] },
      "textbox frame box": {},
      "textbox frame tray": {},
    });
  });

  test("lists the style's own element for an `image` set only inside a media query, and warns for it alone", () => {
    const style = `define style.box {
  (@media (min-width: 1px)) { image = "ui_box" }
}
`;
    const held = compile(`replace layout textbox {
  box { image }
  px
  slot { dialogue | action }
}

${style}`);
    expect(held.diagnostics).toEqual([]);
    expect(held.program.styleImages).toEqual({ box: {} });
    const empty = compile(`replace layout textbox {
  box
  slot { dialogue | action }
}

${style}`);
    expect(empty.diagnostics).toEqual([{ message: coded("style-image-holder", { target: "box" }), text: "image" }]);
  });

  test("reads no subject from inside a selector's arguments", () => {
    const { program, diagnostics } = compile(`replace layout textbox {
  box { image }
  ribbon
  slot { dialogue | action }
}

define style.box {
  (@not(@is(tray), ribbon)) { image = "ui_box" }
}
`);
    expect(program.styleImages).toEqual({ box: {} });
    expect(diagnostics).toEqual([]);
  });

  test("warns for the style's own element when one arm of a grouped selector is the element itself", () => {
    const { program, diagnostics } = compile(`replace layout textbox {
  box {
    ribbon { image }
  }
  slot { dialogue | action }
}

define style.box {
  (@hovered, > ribbon) { image = "ui_box" }
}
`);
    expect(program.styleImages).toEqual({ box: {}, "box > ribbon": { always: true } });
    expect(diagnostics).toEqual([{ message: coded("style-image-holder", { target: "box" }), text: "image" }]);
  });

  test("gives a nested block the enclosing selector's self arm as well as its other arms", () => {
    const style = `define style.box {
  (@hovered, > ribbon) {
    (@focused) { image = "none" }
  }
}
`;
    const held = compile(`replace layout textbox {
  box {
    image
    ribbon { image }
    slot { dialogue | action }
  }
}

${style}`);
    expect(held.diagnostics).toEqual([]);
    expect(held.program.styleImages).toEqual({ box: {}, "box > ribbon": {} });
    const empty = compile(`replace layout textbox {
  box {
    ribbon { image }
    slot { dialogue | action }
  }
}

${style}`);
    expect(empty.diagnostics).toEqual([{ message: coded("style-image-holder", { target: "box" }), text: "image" }]);
  });

  test("lists no condition the stylesheet refuses after a combinator", () => {
    const { program, diagnostics } = compile(`replace layout textbox {
  frame {
    ribbon { image }
    slot { dialogue | action }
  }
}

override style.textbox {
  (>> frame) {
    (> ribbon) {
      image = "none"
      (@showing(hud)) { image = "none" }
    }
  }
}
`);
    expect(diagnostics.some((d) => isCoded(d.message, "showing-state-after-combinator"))).toBe(true);
    expect(program.styleImages).toEqual({ "textbox frame > ribbon": {} });
  });

  test("finds the `image` a component places in the element", () => {
    const { diagnostics } = compile(`component picture_part {
  image
}

replace layout textbox {
  box {
    picture_part
  }
  slot { dialogue | action }
}

define style.box {
  image = "ui_box"
}
`);
    expect(diagnostics.filter((d) => isCoded(d.message, "style-image-holder"))).toEqual([]);
  });

  test("lists each class of an element name with its own conditions", () => {
    const { program } = compile(`replace layout textbox {
  frame {
    box.left { image }
    box.right { image }
    slot { dialogue | action }
  }
}

override style.textbox {
  (>> frame) {
    (box.right) { image = "ui_box" }
  }
  (@showing(hud)) {
    (>> frame) {
      (box.left) {
        image = "ui_box:shape.action"
      }
    }
  }
}
`);
    expect(program.styleImages).toEqual({ "textbox frame box.left": { showing: ["hud"] }, "textbox frame box.right": { always: true } });
  });

  test("lists the children a `> *` block reaches under its element, and warns when none holds an `image`", () => {
    const style = `override style.textbox {
  (>> frame > *) { image = "ui_box" }
}
`;
    const held = compile(`replace layout textbox {
  frame {
    box { image }
  }
  slot { dialogue | action }
}

${style}`);
    expect(held.program.styleImages).toEqual({ "textbox frame > *": { always: true } });
    expect(held.diagnostics).toEqual([]);
    const empty = compile(`replace layout textbox {
  frame {
    box
  }
  slot { dialogue | action }
}

${style}`);
    expect(empty.diagnostics).toEqual([{ message: coded("style-image-holder", { target: "textbox frame > *" }), text: "image" }]);
    const childless = compile(`replace layout textbox {
  frame
  slot { dialogue | action }
}

${style}`);
    expect(childless.diagnostics).toEqual([{ message: coded("style-image-holder", { target: "textbox frame > *" }), text: "image" }]);
  });

  test("lists a nested block's subject with the elements it sits in, so a same-name element elsewhere is a different subject", () => {
    const { program, diagnostics } = compile(`replace layout textbox {
  frame {
    box { image }
  }
  box { image }
  slot { dialogue | action }
}

layout hud {
  ribbon
}

define style.box {
  image = "ui_box"
}

override style.textbox {
  (@showing(hud)) {
    (>> frame) {
      (> box) { image = "ui_box:shape.action" }
    }
  }
}
`);
    expect(diagnostics).toEqual([]);
    expect(program.styleImages).toEqual({ box: { always: true }, "textbox frame > box": { showing: ["hud"] } });
  });

  test("counts a picture set under an element state, such as `@opened`, as conditional", () => {
    const { program } = compile(`replace layout textbox {
  box { image }
  slot { dialogue | action }
}

define style.box {
  (@opened) { image = "ui_box" }
}
`);
    expect(program.styleImages).toEqual({ box: {} });
  });

  test("lists an inline `#image=none` with no picture it always sets", () => {
    const { program } = compile(`${BOXED}
layout menu {
  confirm #image=none { image }
}
`);
    expect(program.styleImages).toEqual({ confirm: {} });
  });

  test("reads a compound selector's element, not its class", () => {
    const { program, diagnostics } = compile(`replace layout textbox {
  frame {
    box.raised
    tray.raised { image }
    slot { dialogue | action }
  }
}

override style.textbox {
  (>> frame) {
    (> box.raised) { image = "ui_box" }
  }
}
`);
    expect(program.styleImages).toEqual({ "textbox frame > box.raised": { always: true } });
    expect(diagnostics).toEqual([{ message: coded("style-image-holder", { target: "textbox frame > box.raised" }), text: "image" }]);
  });

  test("finds the `image` a loop places directly in the element", () => {
    const { diagnostics } = compile(`replace layout textbox {
  box {
    for item in bag do
      image
    end
    slot { dialogue | action }
  }
}

define style.box {
  image = "ui_box"
}
`);
    expect(diagnostics.filter((d) => isCoded(d.message, "style-image-holder"))).toEqual([]);
  });

  test("lists every subject of a grouped nested selector, and warns for each that holds no `image`", () => {
    const { program, diagnostics } = compile(`replace layout textbox {
  frame {
    box { image }
    tray { image }
    ribbon
    slot { dialogue | action }
  }
}

override style.textbox {
  (>> frame) {
    (box, tray, ribbon) { image = "ui_box" }
  }
}
`);
    expect(program.styleImages).toEqual({
      "textbox frame ribbon": { always: true },
      "textbox frame box": { always: true },
      "textbox frame tray": { always: true },
    });
    expect(diagnostics).toEqual([{ message: coded("style-image-holder", { target: "textbox frame ribbon" }), text: "image" }]);
  });

  test("lists an element whose picture is set only inline, with no conditions", () => {
    const { program } = compile(`${BOXED}
layout menu {
  confirm #image=ui_box:header.on { image }
}
`);
    expect(program.styleImages).toEqual({ confirm: {} });
  });

  test("reports an option the picture does not draw, and a name that is no picture, as a script line does", () => {
    const { diagnostics } = compile(`${BOXED}
define style.box {
  image = "ui_box:shape.torn"
  (@hovered) { image = "nobox" }
}

scene start
  [[show box ui_box:shape.torn]]
  [[show box nobox]]
  Hello.
end
`);
    const of = (text: string) => diagnostics.filter((d) => d.text === text).map((d) => d.message);
    expect(of("ui_box:shape.torn")).toEqual([
      coded("unknown-attribute", { attribute: "shape.torn" }),
      coded("unknown-attribute", { attribute: "shape.torn" }),
    ]);
    expect(of("nobox")).toEqual([coded("unresolved-name", { type: "image", name: "nobox" }), coded("unresolved-name", { type: "image", name: "nobox" })]);
  });

  test("warns when the style's elements hold no `image`", () => {
    const { diagnostics } = compile(`${BOXED}
override style.textbox {
  (>> frame) { image = "ui_box" }
}
`);
    expect(diagnostics).toEqual([{ message: coded("style-image-holder", { target: "textbox frame" }), text: "image" }]);
  });

  test("warns at a background image written with options", () => {
    const { diagnostics } = compile(`${BOXED}
override style.textbox {
  (>> frame) { background_image = "ui_box:shape.action" }
}
`);
    expect(diagnostics).toEqual([
      {
        message: coded("options-on-background-image"),
        text: "ui_box:shape.action",
      },
    ]);
  });

  test("warns at a bound inline value", () => {
    const { diagnostics } = compile(`${BOXED}
layout menu {
  confirm #image={look} { image }
}

local look = "ui_box"
`);
    expect(diagnostics).toContainEqual({ message: coded("bound-image-prop"), text: "{look}" });
  });
});
