import type { File } from "@impower/sparkdown/src/compiler/types";
import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const svg = (name: string, ...layers: string[]): File =>
  ({
    uri: `inmemory:///${name}.svg`,
    type: "image",
    name,
    ext: "svg",
    src: `/file:/proj/${name}.svg?v=1`,
    data: `<svg xmlns="http://www.w3.org/2000/svg">${layers.map((layer) => `<g data-name="${layer}"/>`).join("")}</svg>`,
  }) as File;

const DECLARED = `define image.HAPPY {
  src = "/happy.png"
}
define image.SAD {
  src = "/sad.png"
}
define item {
  store icon: any = image.HAPPY
}
define item.sword {
  icon = image.HAPPY
}
store pic: any = "HAPPY"
store sad = false
store look = image.mia:face.sad
store none: any = nil
`;

const open = async (layout: string, writes: readonly string[] = [], declared = "") => {
  const h = createHarness(
    `${DECLARED}${declared}
replace layout main {
  holder {
  ${layout}
  }
}

scene start
  ${[...writes, "Hello."].join("\n  ")}
end
`,
    0,
    { reactive: true, assets: [svg("mia", "face.happy default", "face.sad")] },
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

interface Sent {
  name?: string;
  type?: string;
  style?: Record<string, unknown>;
  attributes?: Record<string, unknown>;
}

const sentTo = (h: UIHarness, within = "holder"): Sent[] =>
  wire(h.messages)
    .filter((m) => m?.method === "ui/create" && m.params.element?.includes(`-${within}-`) && m.params.name !== within)
    .map(({ params: { name, type, style, attributes } }) => ({ name, type, style, attributes }));

const shownIn = (h: UIHarness, within = "holder") => {
  const elements = new Map<string, Required<Pick<Sent, "name" | "style" | "attributes">>>();
  for (const { method, params } of wire(h.messages)) {
    if (method === "ui/create" && params.element?.includes(`-${within}-`)) {
      elements.set(params.element, { name: params.name, style: { ...params.style }, attributes: { ...params.attributes } });
    } else if (method === "ui/update" && elements.has(params.element)) {
      Object.assign(elements.get(params.element)!.style, params.style);
      Object.assign(elements.get(params.element)!.attributes, params.attributes);
    } else if (method === "ui/destroy") {
      elements.delete(params.element);
    }
  }
  const named = (name: string) => [...elements.values()].filter((element) => element.name === name);
  return {
    background: named("instance").map(({ style }) => style["background_image"]),
    file: named("object").map(({ attributes }) => attributes["src"]),
  };
};

const drawn = (file: string) => ({ background: [`url("${file}")`], file: [file] });

const layersDrawn = (value: unknown): string[] =>
  [...decodeURIComponent(String(value)).matchAll(/data-name='([^']+)'/g)].map((match) => match[1]!);

const EMPTY = { background: [""], file: [] };

describe("an `image` element draws the picture its `#src` names (I-4768)", () => {
  test("a written reference sends the page what quoted content sends", async () => {
    const quoted = sentTo(await open('image "HAPPY"'));
    expect(quoted.map(({ name, type }) => [name, type])).toEqual([
      ["image", "div"],
      ["instance", "span"],
      ["object", "img"],
    ]);
    expect(sentTo(await open("image #src=image.HAPPY"))).toEqual(quoted);
  });

  test.each(["image #src=image.HAPPY", 'image #src="HAPPY"', "image #src={pic}", 'image #src="{pic}"', "image #src={item.sword.icon}"])(
    "`%s` draws the picture",
    async (element) => {
      expect(shownIn(await open(element))).toEqual(drawn("/happy.png"));
    },
  );

  test("its other props stay on the element, which is given no `src`", async () => {
    const [element] = sentTo(await open('image #src=image.HAPPY #alt="A face" #opacity=0.5'));
    expect(element).toMatchObject({ name: "image", attributes: { alt: "A face" }, style: { opacity: "0.5" } });
    expect(element!.attributes).not.toHaveProperty("src");
  });

  test.each(["image.HAPPY", '"HAPPY"', "{pic}"])("`#src=%s` is drawn over quoted content", async (source) => {
    expect(shownIn(await open(`image "SAD" #src=${source}`))).toEqual(drawn("/happy.png"));
  });

  test("a written look and a live one draw their chosen layers", async () => {
    for (const source of ["image.mia:face.sad", "{look}"]) {
      const { background, file } = shownIn(await open(`image #src=${source}`));
      expect(background.map(layersDrawn), source).toEqual([["face.sad"]]);
      expect(file.map(layersDrawn), source).toEqual([["face.sad"]]);
    }
  });

  test("a string that is no picture's name is drawn as content's is", async () => {
    for (const css of ["black", "linear-gradient(red, blue)", "none"]) {
      expect(shownIn(await open(`image #src="${css}"`)), css).toEqual(shownIn(await open(`image "${css}"`)));
    }
  });

  test("a picture the project does not have, and a value that is nil, draw nothing", async () => {
    for (const element of ["image #src=image.nowhere", "image #src={none}", 'image "SAD" #src={none}']) {
      expect(shownIn(await open(element)), element).toEqual(EMPTY);
    }
  });

  test("another element keeps `src` as an attribute", async () => {
    for (const source of ["a.png", "image.HAPPY", "image.mia:face.sad"]) {
      const h = await open(`picture #src=${source}`);
      const [element] = sentTo(h);
      expect(element!.attributes).toEqual({ src: source });
    }
  });
});

describe("a live `#src` redraws when its value changes (I-4768)", () => {
  test("to another picture, in the elements it already has", async () => {
    const h = await open("image #src={if sad then image.SAD else image.HAPPY}");
    expect(shownIn(h)).toEqual(drawn("/happy.png"));
    const before = h.messages.length;
    await setAndRefresh(h, "sad", true);
    expect(shownIn(h)).toEqual(drawn("/sad.png"));
    expect(wire(h.messages.slice(before)).filter(({ method }) => ["ui/create", "ui/destroy"].includes(method))).toEqual([]);
  });

  test("to a look, whose layers it draws", async () => {
    const h = await open("image #src={if sad then image.mia:face.sad else image.HAPPY}");
    await setAndRefresh(h, "sad", true);
    expect(shownIn(h).background.map(layersDrawn)).toEqual([["face.sad"]]);
    expect(shownIn(h).file.map(layersDrawn)).toEqual([["face.sad"]]);
  });

  test("to CSS, which has no file, and back", async () => {
    const h = await open("image #src={pic}");
    await setAndRefresh(h, "pic", "linear-gradient(red, blue)");
    expect(shownIn(h)).toEqual({ background: ["linear-gradient(red, blue)"], file: [] });
    await setAndRefresh(h, "pic", "SAD");
    expect(shownIn(h)).toEqual(drawn("/sad.png"));
  });

  test("to nil, which draws nothing, and from it", async () => {
    const h = await open("image #src={if sad then nil else image.HAPPY}");
    await setAndRefresh(h, "sad", true);
    expect(shownIn(h)).toEqual(EMPTY);
    await setAndRefresh(h, "sad", false);
    expect(shownIn(h)).toEqual(drawn("/happy.png"));
  });

  test("when a field of the definition it reads changes", async () => {
    const h = await open("image #src={item.sword.icon}", ["& item.sword.icon = image.SAD"]);
    expect(shownIn(h)).toEqual(drawn("/happy.png"));
    h.game.continue();
    await flushMicrotasks(20);
    h.game.module.ui.refreshLayouts();
    await flushMicrotasks(20);
    expect(shownIn(h)).toEqual(drawn("/sad.png"));
  });

  test("and sends nothing while its value stays the same picture", async () => {
    const h = await open('image #src={if sad then "HAPPY" else "HAPPY"}');
    const before = h.messages.length;
    await setAndRefresh(h, "sad", true);
    expect(wire(h.messages.slice(before)).filter(({ method }) => method === "ui/update")).toEqual([]);
  });

  test("in each pass of a `for`", async () => {
    const h = await open('for name in {"HAPPY", "SAD"} do\n    image #src={name}\n  end');
    expect(shownIn(h)).toEqual({ background: ['url("/happy.png")', 'url("/sad.png")'], file: ["/happy.png", "/sad.png"] });
  });
});

describe("an element around a `#src` picture counts as showing (I-4768)", () => {
  const showing = async (element: string) => {
    const source = `${DECLARED}
layout hud {
  emblem { ${element} }
}

define style.hud {
  (@showing(emblem)) { opacity = 0.5 }
}

scene start
  Hello.
end
`;
    const h = createHarness(source, 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    await flushMicrotasks(10);
    const ui = h.game.module.ui;
    await ui.openLayout("hud");
    await flushMicrotasks(10);
    return { h, names: () => ui.showingNames() };
  };

  test("as one around quoted content does, and no longer once its value is nil", async () => {
    expect((await showing('image "HAPPY"')).names()).toContain("emblem");
    const { h, names } = await showing("image #src={if sad then nil else image.HAPPY}");
    expect(names()).toContain("emblem");
    await setAndRefresh(h, "sad", true);
    expect(names()).not.toContain("emblem");
  });
});
