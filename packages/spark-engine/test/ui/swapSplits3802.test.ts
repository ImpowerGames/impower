import { describe, expect, test } from "vitest";
import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { hasFiniteHideMotion } from "../../src/game/core/utils/presenceStyleBlocks";
import { WriteImageMessage } from "../../src/game/modules/ui/classes/messages/WriteImageMessage";
import { atRest, branchSource, destroyed, fades, finish, ids, letters, lineBatches, looks, marked, NO_BOX, openStage, play, settle, wire, written } from "./harness/swapStage";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const caption = { text: { caption: letters("Out.") } };

const begin = async (source: string, options: Parameters<typeof openStage>[1] = {}) => {
  const h = await openStage(source, options);
  await play(h, caption);
  await settle(h);
  h.reset();
  return h;
};

const turn = async (h: UIHarness, line: Record<string, unknown> = caption) => {
  setGlobal(h.game.vm, "shown", true);
  return play(h, line);
};

const asked = (messages: any[], method: string, key: "effects" | "choices") =>
  wire(messages)
    .filter((m: any) => m?.method === method)
    .map((m: any) => m.params[key].map(({ element }: any) => element as string));

const named = (h: UIHarness): string[] =>
  h.messages.flatMap((m: any) => (m?.params?.waitsForPictures ?? []).flatMap(({ params }: any) => params.elements)).sort();

const ONE = (old: string, next: string) => `
  if shown then
    ${next} { text "Next" }
  else
    ${old} { text "Old" }
  end`;

describe("a leaving motion written across an element's styles (#3802)", () => {
  test("is waited for as one written in a single style is", async () => {
    const h = await begin(`${NO_BOX}
store shown = false

define style.card {
  opacity = 1
  transition = "opacity 0.4s"
}

define style.fading {
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}

layout main {
  spot #swap=wait {${ONE("plate.card.fading", "badge.card.fading")}
  }
  caption #clear { text }
}
`);
    const [plate] = ids(h, "plate");
    await turn(h);
    const [badge] = ids(h, "badge");
    expect(destroyed(h.messages)).toEqual([]);
    expect(looks([lineBatches(h)[0]])).toContainEqual([plate, "hide"]);
    expect(marked(h.messages)).toContainEqual([badge, "waiting"]);
    expect(looks(h.messages)).not.toContainEqual([badge, "show"]);
    await finish(h, "hide");
    expect(destroyed(h.messages)).toEqual([plate]);
    expect(looks(h.messages)).toContainEqual([badge, "show"]);
    await settle(h);
    expect(atRest(h)).toEqual([]);
  });

  const HIDE = "(@hide)";
  test.each<[string, Record<string, Record<string, unknown>>, boolean]>([
    ["a transition beside the block", { a: { transition: "opacity 0.4s" }, b: { [HIDE]: { opacity: 0 } } }, true],
    ["only a duration beside the block", { a: { transition_duration: "0.4s" }, b: { [HIDE]: { opacity: 0 } } }, true],
    ["an animation's duration beside its name", { a: { animation_duration: "0.4s" }, b: { [HIDE]: { animation_name: "out" } } }, true],
    ["a block that turns the transition off", { a: { transition: "opacity 0.4s" }, b: { [HIDE]: { transition: "none" } } }, false],
    ["no block", { a: { transition: "opacity 0.4s" }, b: { opacity: 1 } }, false],
    ["an endless animation beside the block", { a: { animation: "turn 0.3s infinite" }, b: { [HIDE]: { opacity: 0 } } }, false],
    ["an arrival's animation beside the block", { a: { animation: "pop 0.3s" }, b: { [HIDE]: { opacity: 0 } } }, false],
  ])("is found with %s", (_name, styles, moves) => {
    expect(hasFiniteHideMotion(styles, ["a", "b"])).toBe(moves);
    expect(hasFiniteHideMotion(styles, ["b", "a"])).toBe(moves);
  });
});

describe("one request for elements of more than one waiting group (#3802)", () => {
  test("an animation starts in each group when that group comes in, and outside with the line", async () => {
    const h = await begin(
      `${NO_BOX}
store shown = false
${fades("badge", "moon", "plate", "lamp")}

layout main {
  spot #swap=wait {${ONE("plate", "badge.lit")}
  }
  side #swap=wait {${ONE("lamp", "moon.lit")}
  }
  star.lit { text "Star" }
  caption #clear { text }
}
`,
      { holdAnimations: true },
    );
    const [plate] = ids(h, "plate");
    const [lamp] = ids(h, "lamp");
    const [star] = ids(h, "star");
    await turn(h);
    const [badge] = ids(h, "badge");
    const [moon] = ids(h, "moon");
    const effects = ["badge", "star", "moon"].flatMap((name) => (h.game.module.ui as any).findElements(name).map((element: any) => ({ element, animations: [] })));
    void (h.game.module.ui as any).parts.timeline.animateElements(effects);
    await flushMicrotasks(20);
    expect(asked(h.messages, "ui/animate", "effects")).toEqual([[star]]);
    await finish(h, "hide", lamp);
    expect(asked(h.messages, "ui/animate", "effects")).toEqual([[star], [moon]]);
    await finish(h, "hide", plate);
    expect(asked(h.messages, "ui/animate", "effects")).toEqual([[star], [moon], [badge]]);
    await settle(h);
    expect(atRest(h)).toEqual([]);
  });

  const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="shape.round default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#000"/></g>
<g data-name="shape.flat"><path data-name="rim" d="M10,10 L90,10 L90,90 L10,90Z" fill="#000"/></g>
</svg>`;

  test("a picture its style changes with the line bends once its group is in, and one outside with the line", async () => {
    const look = (name: string) => `define style.${name} {
  image = "ui_box:shape.round"
  (@showing(note)) { image = "ui_box:shape.flat" }
}
`;
    const h = createHarness(
      `${NO_BOX}
store shown = false
${fades("badge", "plate")}
${look("inner")}
${look("outer")}
layout main {
  outer { image }
  spot #swap=wait {
    if shown then
      badge { inner { image } }
    else
      plate { text "?" }
    end
  }
  note #clear { text }
  caption #clear { text }
}

scene start
  Begin.
end
`,
      0,
      {
        reactive: true,
        autoOpenAll: false,
        assets: [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX }] as never,
        holdPresence: true,
        holdWords: true,
        beforeConnect: (game) => {
          game.context.system.previewing = undefined;
          game.context.system.composeBeats = true;
        },
      },
    );
    await h.ready;
    expect(h.errors).toEqual([]);
    await play(h, caption);
    await settle(h);
    h.reset();
    await turn(h, { text: { note: letters("Note.") } });
    const [outer] = ids(h, "outer");
    const [inner] = ids(h, "inner");
    expect(asked(h.messages, "ui/style-bends", "choices").flat()).toEqual([outer]);
    await finish(h, "hide");
    expect(asked(h.messages, "ui/style-bends", "choices")).toEqual([[outer], [inner]]);
  });
});

describe("one write for an element in each of two waiting groups (#3802)", () => {
  const FILLED = "{ said { text } photo { image } }";
  const twice = `${NO_BOX}
store shown = false
${fades("badge", "moon", "plate", "lamp")}

layout main {
  spot #swap=wait {${ONE("plate", "badge").replace('{ text "Next" }', FILLED)}
  }
  side #swap=wait {${ONE("lamp", "moon").replace('{ text "Next" }', FILLED)}
  }
  caption #clear { text }
}
`;

  test("goes to each when its group comes in, and nothing of it goes before", async () => {
    const h = await begin(twice);
    const [plate] = ids(h, "plate");
    const [lamp] = ids(h, "lamp");
    await turn(h);
    h.reset();
    await play(h, { text: { said: letters("Hi.") }, image: { photo: [{ control: "show", assets: ["tree"] }] } });
    const said = ids(h, "said");
    const photo = ids(h, "photo");
    expect([said.length, photo.length]).toEqual([2, 2]);
    const writes = () => wire(h.messages).filter((m: any) => m?.method === "ui/write-text" || m?.method === "ui/write-image");
    const sent = (method: string) => writes().filter((m: any) => m.method === method && !m.params.held).map((m: any) => m.params.elements);
    expect(writes().filter((m: any) => m.params.elements?.length === 0)).toEqual([]);
    expect(sent("ui/write-text")).toEqual([]);
    expect(sent("ui/write-image")).toEqual([]);
    expect(named(h)).toEqual([...photo].sort());
    await finish(h, "hide", lamp);
    expect(sent("ui/write-image")).toEqual([[photo[1]]]);
    await finish(h, "hide", plate);
    expect(sent("ui/write-image")).toEqual([[photo[1]], [photo[0]]]);
    await settle(h);
    expect(writes().filter((m: any) => m.method === "ui/write-text" && m.params.instructions.length > 0).flatMap((m: any) => m.params.elements).sort()).toEqual([...said].sort());
    expect(writes().filter((m: any) => m.params.elements?.length === 0)).toEqual([]);
    expect(named(h)).toEqual([...photo].sort());
    expect(atRest(h)).toEqual([]);
  });

  test("names its picture for a group and for an element outside", async () => {
    const h = await begin(twice.replace("  caption #clear", "  photo { image }\n  caption #clear"));
    await turn(h);
    h.reset();
    await play(h, { text: caption.text, image: { photo: [{ control: "show", assets: ["tree"] }] } });
    const photo = ids(h, "photo");
    expect(photo).toHaveLength(3);
    const sent = wire(h.messages).filter((m: any) => m?.method === "ui/write-image").flatMap((m: any) => m.params.elements);
    expect([...new Set([...sent, ...named(h)])].sort()).toEqual([...photo].sort());
    await settle(h);
    expect(atRest(h)).toEqual([]);
  });

  test("names a picture that is all its batch holds", async () => {
    const h = await begin(twice);
    const [plate] = ids(h, "plate");
    await turn(h);
    h.reset();
    const photo = ids(h, "photo");
    const request = WriteImageMessage.type.request({ target: "photo", elements: photo, instructions: [], instant: false });
    void (h.game.module.ui as any).parts.composer.sendBend(request);
    expect(named(h)).toEqual([...photo].sort());
    expect(wire(h.messages).filter((m: any) => m?.method === "ui/write-image")).toEqual([]);
    await finish(h, "hide", plate);
    expect(wire(h.messages).filter((m: any) => m?.method === "ui/write-image").map((m: any) => m.params.elements)).toEqual([[photo[0]]]);
  });
});

describe("a line that waits for its motion and has none (#3802)", () => {
  test("still types words that stand both in a group that waits and outside it", async () => {
    const source = branchSource().replaceAll("#clear { text }", "{ text }").replace("  caption { text }", "  caption { text }\n  said { text }");
    const h = await begin(source);
    await turn(h, {});
    h.reset();
    const layout = { main: [{ control: "open", name: "main", wait: true }] };
    await play(h, { text: { said: letters("Hi.") }, layout });
    await finish(h, "hide");
    await settle(h);
    const typed = written(h.messages, "said").filter((m: any) => !m.params.held);
    expect(typed.flatMap((m: any) => m.params.elements).sort()).toEqual(ids(h, "said").sort());
    expect(typed.some((m: any) => m.params.instant)).toBe(false);
    expect(atRest(h)).toEqual([]);
  });

  test("still types its words in a group that waits, once the group is in", async () => {
    const h = await begin(branchSource().replaceAll("#clear { text }", "{ text }"));
    await turn(h, { text: { said: letters("Oh.") } });
    h.reset();
    const layout = { main: [{ control: "open", name: "main", wait: true }] };
    await play(h, { text: { said: letters("Hi.") }, layout });
    expect(written(h.messages, "said")).toEqual([]);
    await finish(h, "hide");
    await settle(h);
    const typed = written(h.messages, "said").filter((m: any) => !m.params.held);
    expect(typed).toHaveLength(1);
    expect(typed[0].params.instant).not.toBe(true);
    expect(atRest(h)).toEqual([]);
  });
});
