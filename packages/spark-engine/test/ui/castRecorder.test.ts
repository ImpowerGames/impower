import { writtenTemplateLabel } from "@impower/sparkdown/src/compiler/syntax";
import { describe, expect, test } from "vitest";
import type { ImageInstruction, LayoutInstruction, TextInstruction } from "../../src/game/core/types/Instruction";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { CastRecorder } from "../../src/game/modules/ui/channels/CastRecorder";
import { ImageChannel } from "../../src/game/modules/ui/channels/ImageChannel";
import { PageChannel } from "../../src/game/modules/ui/channels/PageChannel";
import { LayoutCatalog } from "../../src/game/modules/ui/inspect/LayoutCatalog";
import type { UIContext } from "../../src/game/modules/ui/media/PictureResolver";
import { UIStateStore } from "../../src/game/modules/ui/state/UIStateStore";
import type { CastEntry } from "../../src/game/modules/ui/types/CastState";
import { LiveClears } from "../../src/game/modules/ui/utils/liveClears";
import { pictureShown } from "../../src/game/modules/ui/utils/pictureSequence";
import { compileProgram } from "../harness/compileProgram";

const show = (asset: string, more: Partial<ImageInstruction> = {}): ImageInstruction => ({ control: "show", assets: [asset], ...more });

const hide: ImageInstruction = { control: "hide" };

const says = (text: string): TextInstruction[] => [{ control: "show", text }] as TextInstruction[];

const sparkleOf = (layouts: string) => compileProgram(layouts).sparkle;

const cast = (portrait: string) => `replace layout main {
  cast {
    template.actor {
      ${portrait} { image }
      content #kind=dialogue { text }
    }
  }
}
`;

const PLAIN = sparkleOf(cast("portrait"));

const CLEARED = sparkleOf(cast("portrait #clear"));

function recorderOf(sparkle = PLAIN) {
  const store = new UIStateStore();
  const now = {
    sparkle,
    open: ["main"],
    env: undefined as Record<string, unknown> | undefined,
    envs: [] as string[],
    context: {
      character: { mia: {}, sam: {}, portrait: {} },
      animation: { crouch: { timing: {} }, bob: { timing: { iterations: "infinite" } } },
    } as unknown as UIContext,
  };
  const page = new PageChannel(store, ...([] as unknown as [never, never, never, never, never]));
  const recorder = new CastRecorder(
    store,
    page,
    new ImageChannel({ pictures: { getFraming: (name?: string) => (name ? { x: name === "left" ? 0.25 : 0.75, y: 0.5, zoom: 1 } : undefined) } } as never, {} as never),
    new LiveClears({
      game: () => ({ program: { sparkle: now.sparkle } }),
      catalog: () => new LayoutCatalog({ sparkle: () => now.sparkle, context: () => undefined }),
    } as never),
    {
      drawingsAt: () => [],
      drawnTimes: () => new Set([0]),
      drawsWithin: () => true,
      envOf: (_layout, _node, mounted) => mounted ?? {},
      labelOf: (_layout, template, key, envOf) => (template.props[key]?.kind === "binding" ? String(envOf()["who"]) : writtenTemplateLabel(template, key)),
    },
    {
      sparkle: () => now.sparkle,
      context: () => now.context,
      mountedEnv: (key) => {
        now.envs.push(key);
        return now.env;
      },
      showingAt: (layout) => layout,
      showingsAfter: () => now.open,
      showingsClosedBy: (events) => new Set(events.flatMap(({ name, control }) => (control === "close" ? [name] : []))),
    },
  );
  let beats = 0;
  const beat = (instructions: Partial<Instructions>, key = String((beats += 1))) => {
    page.shown(key);
    return recorder.record({ ...instructions, uuid: key } as unknown as Instructions);
  };
  const speak = (character: string, words: string, more: Partial<Instructions> = {}) =>
    beat({ speaker: { character } as never, text: { dialogue: says(words) }, ...more });
  const said = (entry: CastEntry) => (entry.text?.["dialogue"] ?? []).map(({ text }) => text).join("");
  const pictureOf = (entry: CastEntry, target = "portrait") => {
    const events = entry.image && Object.hasOwn(entry.image, target) ? entry.image[target]! : [];
    return pictureShown(events) ? events.findLast((e) => e.assets?.length)!.assets!.join() : "";
  };
  const cards = () => recorder.entries("main").map((entry) => [entry.id, entry.speaker, pictureOf(entry), said(entry)]);
  return { store, now, page, recorder, beat, speak, cards, pictureOf };
}

describe("who a cast holds", () => {
  test("a picture and the words of its character make one entry, and each character has their own", () => {
    const t = recorderOf();
    const writes = t.speak("mia", "Hello.", { image: { portrait: [show("mia@happy")] } });
    expect(writes).toEqual([
      { key: "main/0", id: 0, kind: "image", target: "portrait", image: [show("mia@happy", { speaker: "mia" })], view: { picture: false }, exits: false },
      { key: "main/0", id: 0, kind: "text", target: "dialogue", text: says("Hello."), shown: 0 },
    ]);
    t.speak("sam", "Hi.", { image: { portrait: [show("sam@calm")] }, extended: { dialogue: 2 } as never });
    expect(t.cards()).toEqual([
      [0, "mia", "mia@happy", "Hello."],
      [1, "sam", "sam@calm", "Hi."],
    ]);
    expect(t.speak("mia", "Oh.", { image: { portrait: [show("mia@sad")] } }).map(({ id }) => id)).toEqual([0, 0]);
    expect(t.cards()[0]).toEqual([0, "mia", "mia@sad", "Oh."]);
  });

  test("a line's words that go on carry how many of them already show", () => {
    const t = recorderOf();
    expect(t.speak("mia", "Hello there.", { extended: { dialogue: 1 } as never })[0]).toMatchObject({ kind: "text", shown: 1 });
  });

  test("a picture of an unnamed asset belongs to the part before its look, and a target no card holds is passed over", () => {
    const t = recorderOf();
    expect(t.beat({ image: { portrait: [show("cat@asleep")], backdrop: [show("sky")] } }).map(({ target }) => target)).toEqual(["portrait"]);
    expect(t.cards()).toEqual([[0, "cat", "cat@asleep", ""]]);
  });

  test("a menu's words and words for an element no card holds make no entry", () => {
    const t = recorderOf();
    expect(t.beat({ speaker: { character: "mia" } as never, text: { whisper: says("Psst.") } as never })).toEqual([]);
    expect(t.cards()).toEqual([]);
    expect(t.speak("mia", "Go.", { choices: ["dialogue"] })).toEqual([]);
    expect(t.recorder.cast("main/0")).toEqual({ entries: [], next: 0, beat: 2, latest: "mia", key: expect.any(String) });
  });

  test("the last speaker and each character's variant are kept, and a narration line has no last speaker", () => {
    const t = recorderOf();
    t.speak("mia", "Hello.", { variant: "left" } as never);
    t.speak("sam", "Hi.");
    expect(t.recorder.cast("main/0")).toMatchObject({ latest: "sam", variants: { mia: "left" } });
    expect(t.recorder.entries("main").map(({ variant }) => variant)).toEqual(["left", undefined]);
    t.beat({ text: { action: says("Rain.") } });
    expect(t.recorder.cast("main/0")).not.toHaveProperty("latest");
    t.speak("mia", "Again.");
    expect(t.recorder.entries("main")[0]).not.toHaveProperty("variant");
  });

  test("characters and elements may have the names of an object's own methods", () => {
    const t = recorderOf(
      sparkleOf(`replace layout main {
  cast {
    template.actor {
      constructor { image }
      toString { text }
    }
  }
}
`),
    );
    t.beat({
      speaker: { character: "constructor" } as never,
      variant: "left",
      image: { constructor: [show("constructor@happy", { at: "left" })] } as never,
      text: { toString: says("Hi.") } as never,
    });
    const [entry] = t.recorder.entries("main");
    expect([entry!.speaker, entry!.variant, t.pictureOf(entry!, "constructor")]).toEqual(["constructor", "left", "constructor@happy"]);
    expect(Object.entries(entry!.text!)).toEqual([["toString", says("Hi.")]]);
    expect(Object.entries(t.recorder.cast("main/0")!.framings!)).toEqual([["constructor", { constructor: "left" }]]);
  });
});

describe("which card a character gets", () => {
  const TEMPLATES = `replace layout main {
  cast {
    template.actor { portrait { image } }
    template.actor.tall #speaker=mia { portrait { image }; backdrop { image } }
  }
}
`;

  test("the template that names the character is chosen, and only its elements take pictures", () => {
    const t = recorderOf(sparkleOf(TEMPLATES));
    t.beat({ image: { backdrop: [show("mia@far"), show("sam@far")], portrait: [show("sam@calm")] } });
    expect(t.recorder.entries("main").map(({ speaker, template }) => [speaker, template])).toEqual([["mia", 1], ["sam", 0]]);
    expect(t.recorder.entries("main").map((entry) => [t.pictureOf(entry, "backdrop"), t.pictureOf(entry)])).toEqual([["mia@far", ""], ["", "sam@calm"]]);
  });

  test("an entry finds its template again when the templates change places", () => {
    const t = recorderOf(sparkleOf(TEMPLATES));
    t.beat({ image: { portrait: [show("mia@happy")] } });
    const [entry] = t.recorder.entries("main");
    const node = { templates: [{ ...t.now.sparkle!.layouts!["main"]!.children[0] }] };
    const [first, second] = (t.now.sparkle!.layouts!["main"]!.children[0] as unknown as { templates: { classes: string[] }[] }).templates;
    expect(second!.classes).toContain("tall");
    expect(t.recorder.templateOf({ ...node, templates: [second, first] } as never, entry!, "main/0")).toBe(second);
    expect(t.recorder.templateOf({ ...node, templates: [first] } as never, { ...entry!, templateKey: "gone" }, "main/0")).toBe(first);
  });

  test("a template that names a parameter is chosen by what the drawn cast holds for it", () => {
    const t = recorderOf(
      sparkleOf(`component playfield(who) {
  cast {
    template.actor { portrait { image } }
    template.actor.tall #speaker={who} { portrait { image } }
  }
}

replace layout main {
  playfield("mia")
}
`),
    );
    t.now.env = { who: "sam" };
    t.beat({ image: { portrait: [show("mia@happy"), show("sam@calm")] } });
    expect(t.recorder.entries("main").map(({ speaker, template }) => [speaker, template])).toEqual([["mia", 0], ["sam", 1]]);
    expect(new Set(t.now.envs)).toEqual(new Set(["main/0"]));
  });

  test("an element inside a component is one of the card's, and a component that holds itself ends the search", () => {
    const t = recorderOf();
    const element = (tag: string, children: unknown[] = []) => ({ kind: "element", tag, classes: [], props: {}, events: [], children });
    const card = element("box", [element("frame")]);
    t.now.sparkle = {
      layouts: { main: { kind: "layout", name: "main", children: [{ ...element("cast"), templates: [card] }] } },
      components: { frame: { kind: "component", name: "frame", params: [], children: [element("frame"), element("portrait")] } },
    } as never;
    expect(t.recorder.holds(card as never, "portrait", "main/0", "image")).toBe(true);
    expect(t.recorder.holds(card as never, "dialogue", "main/0", "text")).toBe(false);
  });
});

describe("where a character stands and how they pose", () => {
  test("a new picture keeps the place and the pose of the one before, for each character", () => {
    const t = recorderOf();
    t.beat({ image: { portrait: [show("mia@happy", { at: "left", with: [{ name: "bob" }] as never }), show("sam@calm", { at: "right" })] } });
    const [write] = t.beat({ image: { portrait: [show("mia@sad")] } });
    expect(write).toMatchObject({
      image: [{ assets: ["mia@sad"], at: "left", with: [{ name: "bob" }] }],
      view: { picture: true, framing: { x: 0.25, y: 0.5, zoom: 1 } },
    });
    expect(t.recorder.cast("main/0")).toMatchObject({ framings: { mia: { portrait: "left" }, sam: { portrait: "right" } }, poses: { mia: { portrait: [{ name: "bob" }] } } });
    const [moved] = t.beat({ image: { portrait: [show("mia@happy", { at: "right", with: [{ name: "crouch" }] as never })] } });
    expect(moved!.image![0]).toMatchObject({ at: "right", with: [{ name: "crouch" }] });
    expect(moved!.image![0]!.with).toHaveLength(1);
    const [posed] = t.beat({ image: { portrait: [show("mia@sad", { with: [{ name: "bob" }] as never })] } });
    expect(posed!.image).toEqual([show("mia@sad", { speaker: "", at: "right", with: [{ name: "bob" }] as never })]);
    const [again] = t.beat({ image: { portrait: [show("mia@happy", { with: [{ name: "crouch" }] as never })] } });
    expect(again!.image![0]!.with).toEqual([{ name: "crouch" }]);
  });

  test("two characters trade places, and a later picture of each keeps the new one", () => {
    const t = recorderOf();
    t.beat({ image: { portrait: [show("mia@happy", { at: "left" }), show("sam@calm", { at: "right" })] } });
    const moves = t.beat({ image: { mia: [{ control: "animate", to: "right" }], sam: [{ control: "animate", to: "left" }] } as never });
    expect(moves.map(({ id, target, image, exits }) => [id, target, image![0]!.to, exits])).toEqual([[0, "portrait", "right", false], [1, "portrait", "left", false]]);
    expect(t.recorder.cast("main/0")!.framings).toEqual({ mia: { portrait: "right" }, sam: { portrait: "left" } });
    expect(t.beat({ image: { portrait: [show("sam@cross")] } })[0]!.image![0]!.at).toBe("left");
  });

  test.each([
    ["an element", "portrait"],
    ["a character", "mia"],
  ])("a hide of %s takes the place and the pose with it", (_name, target) => {
    const t = recorderOf();
    t.beat({ image: { portrait: [show("mia@happy", { at: "left", with: [{ name: "bob" }] as never })] } });
    t.beat({ image: { [target]: [hide] } as never });
    expect(t.recorder.cast("main/0")).not.toHaveProperty("framings");
    expect(t.recorder.cast("main/0")).not.toHaveProperty("poses");
    expect(t.beat({ image: { portrait: [show("mia@sad")] } })[0]!.image).toEqual([show("mia@sad", { speaker: "" })]);
  });
});

describe("who leaves a cast", () => {
  const both = () => {
    const t = recorderOf();
    t.beat({ image: { portrait: [show("mia@happy"), show("sam@calm")] } });
    return t;
  };

  test("a hidden character leaves, unless they speak in the same beat", () => {
    const t = both();
    const writes = t.speak("mia", "Unseen.", { image: { portrait: [hide] } });
    expect(writes.map(({ id, kind, exits }) => [id, kind, exits])).toEqual([[0, "image", true], [1, "image", true], [0, "text", undefined]]);
    expect(writes.map(({ dropped }) => dropped?.speaker)).toEqual([undefined, "sam", undefined]);
    expect(t.cards()).toEqual([[0, "mia", "", "Unseen."]]);
  });

  test("a hide that names a character reaches only them, on every element that shows them", () => {
    const t = both();
    expect(t.beat({ image: { mia: [hide] } }).map(({ id, target, dropped }) => [id, target, dropped?.speaker])).toEqual([[0, "portrait", "mia"]]);
    expect(t.cards()).toEqual([[1, "sam", "sam@calm", ""]]);
    const [write] = t.beat({ image: { portrait: [show("mia@sad")], mia: [hide] } as never });
    expect(write!.image!.map(({ control }) => control)).toEqual(["show", "hide"]);
    expect(t.cards()).toEqual([[1, "sam", "sam@calm", ""]]);
  });

  test("a name that is an element's too means the element, never the character", () => {
    const t = recorderOf(sparkleOf(`${cast("portrait")}
layout side {
  mia { image }
}
`));
    t.beat({ image: { portrait: [show("mia@happy")] } });
    expect(t.beat({ image: { mia: [hide] } })).toEqual([]);
    expect(t.cards()).toHaveLength(1);
  });

  test("an empty card gives way only once another character comes", () => {
    const t = recorderOf(CLEARED);
    t.beat({ image: { portrait: [show("mia@happy")] } });
    t.beat({ text: { action: says("Rain.") } });
    expect(t.cards()).toEqual([[0, "mia", "", ""]]);
    t.beat({ image: { portrait: [show("sam@calm")] } });
    expect(t.cards()).toEqual([[1, "sam", "sam@calm", ""]]);
  });
});

describe("what a cast forgets by itself", () => {
  test("a `#clear` element is emptied by the next beat, and not by one that goes on with the line", () => {
    const t = recorderOf(CLEARED);
    t.speak("mia", "Hello.", { image: { portrait: [show("mia@happy")] } });
    expect(t.beat({ text: { action: says("Rain.") }, extended: { action: 0 } as never })).toEqual([]);
    expect(t.beat({ text: { action: says("Rain.") } })).toEqual([{ key: "main/0", id: 0, kind: "image", target: "portrait", image: null }]);
    expect(t.cards()).toEqual([[0, "mia", "", "Hello."]]);
  });

  test("words that say nothing neither make nor fill a card whose element is cleared", () => {
    const t = recorderOf(sparkleOf(cast("portrait").replace("content #kind=dialogue {", "content #kind=dialogue #clear {")));
    expect(t.speak("mia", " ")).toEqual([]);
    expect(t.cards()).toEqual([]);
  });

  test("where only one of two elements is marked, the marked one is emptied", () => {
    const t = recorderOf(sparkleOf(cast("portrait #clear { image }\n      framed { portrait").replace("portrait { image }\n      content #kind=dialogue", "portrait { image } }\n      content #kind=dialogue")));
    t.beat({ image: { portrait: [show("mia@happy")] } });
    expect(t.beat({ text: { action: says("Rain.") } })).toEqual([{ key: "main/0", id: 0, kind: "image", target: "portrait", image: null, only: "marked" }]);
    expect(t.recorder.entries("main")[0]!.emptied).toEqual(["image|portrait"]);
    expect(t.cards()).toEqual([[0, "mia", "mia@happy", ""]]);
    t.beat({ image: { portrait: [show("mia@sad")] } });
    expect(t.recorder.entries("main")[0]).not.toHaveProperty("emptied");
  });

  test("a picture stays while the stream still shows its line", () => {
    const t = recorderOf(CLEARED);
    const line = (id: number) => ({ id, template: 0, text: {} });
    t.store.state.streams = { "phone/0": { entries: [line(4)], current: 0 } } as never;
    t.beat({ image: { portrait: [show("mia@happy")] } });
    expect(t.recorder.entries("main")[0]!.lines).toEqual({ portrait: [{ key: "phone/0", index: 0, entry: 4 }] });
    t.store.state.streams = { "phone/0": { entries: [line(4), line(5)], current: 1 } } as never;
    expect(t.beat({ text: { action: says("One.") } })).toEqual([]);
    t.store.state.streams = { "phone/0": { entries: [line(5), line(6)], current: 1 } } as never;
    expect(t.beat({ text: { action: says("Two.") } })).toHaveLength(1);
    expect(t.cards()).toEqual([[0, "mia", "", ""]]);
  });

  test("a picture stays while the text page still shows its line, however the line went on", () => {
    const t = recorderOf(CLEARED);
    const typed = (...words: string[]) => {
      t.page.state.entries = words.map((text) => ({ kind: "action", text: says(text) }));
      t.page.state.current = words.length - 1;
    };
    t.now.open = ["main", "textstream"];
    typed("One.");
    t.beat({ image: { portrait: [show("mia@happy")] } });
    typed("One. And more.", "Two.");
    expect(t.beat({ text: { action: says("Two.") } })).toEqual([]);
    t.now.open = ["main"];
    expect(t.beat({ text: { action: says("Three.") } })).toHaveLength(1);
    expect(t.cards()).toEqual([[0, "mia", "", ""]]);
  });
});

describe("which beats a cast records", () => {
  test("a beat shown again is recorded again from what stood before it", () => {
    const t = recorderOf();
    t.speak("mia", "Hello.", { image: { portrait: [show("mia@happy", { at: "left" })] } });
    const line = { speaker: { character: "sam" }, text: { dialogue: says("Hi.") }, image: { portrait: [show("sam@calm")], mia: [hide] }, uuid: "same" } as unknown as Instructions;
    t.page.shown("same");
    const writes = t.recorder.record(structuredClone(line));
    const state = structuredClone(t.store.state.casts);
    expect(t.cards()).toEqual([[1, "sam", "sam@calm", "Hi."]]);
    expect(t.recorder.record(structuredClone(line))).toEqual(writes);
    expect(t.store.state.casts).toEqual(state);
  });

  test("a beat that waits for the player is recorded as any other", () => {
    const held = recorderOf();
    const plain = recorderOf();
    for (const t of [held, plain]) {
      t.speak("mia", "Hello.");
      t.speak("sam", "Hi.", (t === held ? { hold: true } : {}) as never);
    }
    expect(held.cards()).toHaveLength(2);
    expect(held.cards()).toEqual(plain.cards());
  });

  test("a loaded beat that is shown again is not recorded a second time", () => {
    const t = recorderOf();
    t.speak("mia", "Hello.");
    const { key } = t.recorder.cast("main/0")!;
    t.recorder.loaded();
    t.recorder.started();
    t.page.shown(key!);
    t.recorder.shown(key!);
    expect(t.recorder.cast("main/0")!.beat).toBe(2);
    expect(t.recorder.record(JSON.parse(key!) as Instructions)).toEqual([]);
    expect(t.cards()).toEqual([[0, "mia", "", "Hello."]]);
    t.page.shown(key!);
    t.recorder.shown(key!);
    expect(t.recorder.cast("main/0")!.beat).toBe(2);
  });

  test("a layout that a beat closes starts empty, and one that is not open keeps no cast", () => {
    const t = recorderOf(sparkleOf(`${cast("portrait")}
layout side {
  cast { template.actor { portrait { image } } }
}
`));
    t.now.open = ["main", "side"];
    t.beat({ image: { portrait: [show("mia@happy")] } });
    expect(Object.keys(t.store.state.casts!)).toEqual(["main/0", "side/0"]);
    expect(t.recorder.pictureNames()).toEqual(["mia@happy", "mia@happy"]);
    const close = { layout: [{ name: "side", control: "close" } as unknown as LayoutInstruction] };
    t.beat({ ...close, image: { portrait: [show("sam@calm")] } });
    expect(t.recorder.entries("side").map(({ speaker }) => speaker)).toEqual(["sam"]);
    expect(t.recorder.entries("main")).toHaveLength(2);
    t.now.open = ["main"];
    t.beat({});
    expect(Object.keys(t.store.state.casts!)).toEqual(["main/0"]);
    t.now.open = [];
    t.beat({});
    expect(t.store.state).not.toHaveProperty("casts");
  });

  test("a layout that shows in two places keeps a cast in each, and the one that closes starts empty", () => {
    const t = recorderOf(sparkleOf(`replace layout chat {
  cast { template.actor { portrait { image } } }
}
`));
    const speakers = (showing: string) => t.recorder.entries(showing).map(({ speaker }) => speaker);
    t.now.open = ["phone", "phone/chat", "desk", "desk/chat"];
    t.beat({ image: { portrait: [show("mia@happy")] } });
    expect(Object.keys(t.store.state.casts!)).toEqual(["phone/chat/0", "desk/chat/0"]);
    const close = { layout: [{ name: "desk/chat", control: "close" } as unknown as LayoutInstruction] };
    t.beat({ ...close, image: { portrait: [show("sam@calm")] } });
    expect([speakers("phone/chat"), speakers("desk/chat")]).toEqual([["mia", "sam"], ["sam"]]);
    t.now.open = ["phone", "phone/chat"];
    t.beat({});
    expect(Object.keys(t.store.state.casts!)).toEqual(["phone/chat/0"]);
  });
});
