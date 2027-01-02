import type { File } from "@impower/sparkdown/src/compiler/types";
import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const svg = (name: string, ...layers: string[]): File =>
  ({
    uri: `inmemory:///${name}.svg`,
    type: "image",
    name,
    ext: "svg",
    src: `/file:/proj/${name}.svg?v=1`,
    data: `<svg xmlns="http://www.w3.org/2000/svg">${layers.map((layer) => `<g data-name="${layer}"/>`).join("")}</svg>`,
  }) as File;

const ASSETS = [
  svg("ui_box", "shape.dialogue default", "shape.action"),
  svg("mia", "face.happy default", "face.sad"),
  svg("paper", "sheet"),
];

const DECLARED = `define image.framed {
  src = "/framed.png"
}
define look {
  art: any = image.framed
}
define look.base {
  art = image.framed
}
override look.base {
  art = image.ui_box:shape.action
}
define look.plain {
  art = image.framed
}
define look.bare {
  art = image.ui_box:shape.action
}
override look.bare {
  art = { width = 2 }
}
define card {
  face: any = look.plain
}
define card.base {
  face = look.plain
}
override card.base {
  face {
    art = image.mia:face.sad
  }
}
define frame {
  store art: any = image.ui_box:shape.dialogue
  store width = 1
}
define frame.base {
  art = image.ui_box:shape.dialogue
}
define wall {
  store left: any = frame.base
}
define wall.north {
  left { width = 2 }
}
store hung: any = nil
store sad = false
store shown = image.ui_box:shape.action
`;

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" && Array.isArray(m.params?.messages) ? wire(m.params.messages) : [m],
  );

const styleSent = (h: UIHarness, name: string, prop: string): unknown[] => {
  const ids = new Set(
    wire(h.messages)
      .filter((m) => m?.method === "ui/create" && m.params.name?.split(" ").includes(name))
      .map((m) => m.params.element),
  );
  return wire(h.messages)
    .filter((m) => ["ui/create", "ui/update"].includes(m?.method) && ids.has(m.params.element) && prop in (m.params.style ?? {}))
    .map((m) => m.params.style[prop]);
};

const open = async (layout: string, writes: readonly string[] = [], declared = "") => {
  const h = createHarness(
    `${DECLARED}${declared}
replace layout main {
  ${layout}
}

scene start
  ${[...writes, "Hello."].join("\n  ")}
end
`,
    0,
    { reactive: true, assets: ASSETS },
  );
  await h.ready;
  await flushMicrotasks(10);
  return h;
};

const setAndRefresh = async (h: UIHarness, name: string, value: boolean | string) => {
  setGlobal(h.game.vm, name, value);
  h.game.module.ui.refreshLayouts();
  await flushMicrotasks(20);
};

const layersDrawn = (value: unknown): string[] =>
  [...decodeURIComponent(String(value)).matchAll(/data-name='([^']+)'/g)].map((match) => match[1]!);

describe("a picture given to an inline prop is drawn (I-4767)", () => {
  test("a written reference draws the picture's file as a background", async () => {
    const h = await open("panel #background_image=image.paper");
    expect(styleSent(h, "panel", "background_image").map(layersDrawn)).toEqual([["sheet"]]);
  });

  test("a written look draws its chosen layers as a background", async () => {
    const h = await open("panel #background_image=image.ui_box:shape.action");
    expect(styleSent(h, "panel", "background_image").map(layersDrawn)).toEqual([["shape.action"]]);
  });

  test("a reference to no picture draws nothing", async () => {
    const h = await open("panel #background_image=image.nowhere");
    expect(styleSent(h, "panel", "background_image")).toEqual(["none"]);
  });

  test("a live value holding a look draws it, and then the CSS the value turns to", async () => {
    const h = await open("panel #background_image={shown}");
    expect(styleSent(h, "panel", "background_image").map(layersDrawn)).toEqual([["shape.action"]]);
    await setAndRefresh(h, "shown", "linear-gradient(red, blue)");
    expect(styleSent(h, "panel", "background_image").at(-1)).toBe("linear-gradient(red, blue)");
  });

  test("a live value that turns from a defined picture to a look draws each", async () => {
    const h = await open("panel #background_image={if sad then image.mia:face.sad else image.framed}");
    expect(styleSent(h, "panel", "background_image")).toEqual(['url("/framed.png")']);
    await setAndRefresh(h, "sad", true);
    expect(layersDrawn(styleSent(h, "panel", "background_image").at(-1))).toEqual(["face.sad"]);
  });

  test("a live value draws the picture an override gave it, not the one it held", async () => {
    const h = await open("panel #background_image={look.base.art}");
    expect(styleSent(h, "panel", "background_image").map(layersDrawn)).toEqual([["shape.action"]]);
  });

  test("a live value draws nothing of a look that a table replaced", async () => {
    const h = await open("panel #background_image={look.bare.art}");
    expect(styleSent(h, "panel", "background_image").map(layersDrawn)).toEqual([[]]);
  });

  const pictures: [string, string][] = [
    ["a reference", "image.framed"],
    ["a changed definition", "album.base.art"],
    ["a table made from a definition", 'new image.framed { src = "/other.png" }'],
  ];
  const sheetSent = async (picture: string, ...rows: string[]) => {
    const album = ["define album {", "  store art: any = image.framed", "}", "define album.base {", '  art { src = "/other.png" }', "}"];
    const declared = [...album, 'store tint = "red"', `store pic: any = ${picture}`, ...rows, ""].join("\n");
    const h = await open("panel #background_image={style.sheet.image}", [], declared);
    return styleSent(h, "panel", "background_image");
  };

  test.each(pictures)("a live value draws nothing of %s that a block of a style replaced", async (_, picture) => {
    const rows = ["override style { image = pic }", "define style.sheet {", "  image { color = tint }", "}"];
    const drawn = await sheetSent(picture, ...rows);
    expect(drawn).toEqual(await sheetSent('"framed"', ...rows));
    expect(drawn.join()).not.toMatch(/framed|other/);
  });

  test.each(pictures)("a live value draws %s that replaced a block of a style", async (_, picture) => {
    const alone = await sheetSent(picture, "define style.sheet { image = pic }");
    expect(alone).toEqual(['url("/framed.png")']);
    expect(await sheetSent(picture, "override style {", "  image { color = tint }", "}", "define style.sheet { image = pic }")).toEqual(alone);
  });

  test.each(pictures)("a style written `as` one that only holds %s for others draws its own block alone", async (_, picture) => {
    const declared = [
      "define album {",
      "  store art: any = image.framed",
      "}",
      "define album.base {",
      '  art { src = "/other.png" }',
      "}",
      'store tint = "red"',
      `store pic: any = ${picture}`,
      "override style {",
      "  image { opacity = 0.5 }",
      "}",
      "define style.sheet { image = pic }",
      "define style.box as sheet {",
      "  image { color = tint }",
      "}",
      "",
    ].join("\n");
    const h = await open("box { image }", [], declared);
    const styles = h.game.context["style"] as unknown as Record<string, Record<string, unknown>>;
    expect(styles).not.toHaveProperty("sheet");
    expect(styles["box"]?.["image"]).toEqual({ color: "red" });
  });

  test("a live value draws the picture an override gave a definition that another holds", async () => {
    const h = await open("panel #background_image={card.base.face.art}");
    expect(styleSent(h, "panel", "background_image").map(layersDrawn)).toEqual([["face.sad"]]);
  });

  test("a live value draws the picture a scene put in a held definition, in a copy of its holder", async () => {
    const h = await open(["if hung then", "    panel #background_image={hung.left.art}", "  end"].join("\n"), [
      "& wall.north.left.art = image.ui_box:shape.action",
      "& hung = new wall.north { left = { width = 3 } }",
    ]);
    h.game.continue();
    await flushMicrotasks(20);
    h.game.module.ui.refreshLayouts();
    await flushMicrotasks(20);
    expect(styleSent(h, "panel", "background_image").map(layersDrawn).at(-1)).toEqual(["shape.action"]);
  });

  test("an `image` reference sends the picture's name, with its options", async () => {
    const h = await open("badge #image=image.ui_box:shape.action { image }");
    expect(styleSent(h, "badge", "image")).toEqual(["ui_box:shape.action"]);
  });

  test("a bare name keeps its text, and so does a property that takes no picture", async () => {
    const h = await open("panel #image=ui_box:shape.action #color=image.paper");
    expect(styleSent(h, "panel", "image")).toEqual(["ui_box:shape.action"]);
    expect(styleSent(h, "panel", "color")).toEqual(["image.paper"]);
  });
});
