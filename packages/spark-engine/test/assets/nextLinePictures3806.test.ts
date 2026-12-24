import { type File } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, it } from "vitest";
import { EventMessage } from "../../src/game/core/classes/messages/EventMessage";
import { type Game } from "../../src/game/core/classes/Game";
import { createHarness, flushMicrotasks } from "../ui/harness/uiTestHarness";

const image = (name: string, data?: string): File =>
  ({
    uri: `inmemory:///${name}.svg`,
    type: "image",
    name,
    ext: "svg",
    ...(data ? { data } : {}),
    src: `/file:/proj/${name}.svg?v=1`,
  }) as File;

const looks = (group: string, first: string, second: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="${group}.${first} default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z" fill="#000"/></g>
<g data-name="${group}.${second}"><path data-name="rim" d="M10,10 L90,10 L90,90 L10,90Z" fill="#000"/></g>
<g data-name="${group}.other"><path data-name="rim" d="M20,20 L80,20 L80,80 L20,80Z" fill="#000"/></g>
</svg>`;

const playing = (game: Game) => {
  game.context.system.previewing = undefined;
};

const lineOf = (story: string, text: string) => story.split("\n").findIndex((line) => line.includes(text));

const described = (content: any) => ({
  name: content.imageNames,
  from: (content.pictures ?? []).flatMap((picture: any) => (picture.start ?? []).map((file: any) => file.src)),
  plays: (content.morph?.plays ?? []).map((play: any) => `${play.timing.trigger} ${play.ref.key}`),
});

const writes = (messages: any[], target: string) =>
  messages
    .flatMap((m) => (m?.method === "ui/batch" ? m.params.messages : [m]))
    .filter((m) => m?.method === "ui/write-image" && m.params.target === target)
    .flatMap((m) => m.params.instructions)
    .filter((instruction: any) => instruction?.content)
    .map((instruction: any) => described(instruction.content));

async function play(story: string, assets: File[]) {
  const h = createHarness(story, 0, { autoOpenAll: false, assets, beforeConnect: playing });
  await h.ready;
  const game = h.game as any;
  const from = h.messages.length;
  game.start();
  await flushMicrotasks(10);
  let queued = 0;
  return {
    h,
    async lines(clicks: number) {
      for (let click = 0; click <= clicks; click++) {
        for (let step = 0; step < 12; step++) {
          game._coordinator?.onUpdate({ deltaMS: 200 });
          await flushMicrotasks(5);
          queued = Math.max(queued, game.module.interpreter.queuedBeats.length);
        }
        if (click < clicks) {
          game._coordinator?.onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as any));
        }
      }
    },
    messages: () => h.messages.slice(from),
    lists: () => h.messages.slice(from).filter((m) => m?.method === "assets/draw").map((m) => m.params.pictures as any[]),
    changes: () =>
      h.messages
        .slice(from)
        .filter((m) => m?.method === "assets/draw")
        .map((m) => m.params.pictures.map((p: any) => ({ distance: p.distance, ...described(p.content) })) as any[]),
    readAhead: () => queued,
  };
}

const MORPH = `define morph.turning {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.08
  }
}
`;

const CHANGES = `${MORPH}
scene start
  Line zero.
  [[show portrait mia]]
  Line one.
  [[show portrait mia:face.smile]]
  Line two.
  [[show portrait mia]]
  Line three.
end
`;

const MIA = [image("mia", looks("face", "calm", "smile"))];

describe("the picture the next line changes is listed as that line draws it (#3806)", () => {
  it("with the picture it changes from and the frames between, equal to what the line then writes, and the lines after it at rest", async () => {
    const t = await play(CHANGES, MIA);
    await t.lines(3);
    const written = writes(t.messages(), "portrait");
    expect(written.map((w) => w.name)).toEqual(["mia", "mia:face.smile", "mia"]);
    for (const change of written.slice(1)) {
      expect(change.plays).toEqual([expect.stringMatching(/^change /)]);
      expect(change.from).toHaveLength(1);
    }
    const lists = t.changes();
    expect(lists).toHaveLength(4);
    for (const [index, line] of written.entries()) {
      expect(lists[index]!.filter((p) => p.distance === 1)).toEqual([{ distance: 1, ...line }]);
    }
    expect(lists.flat().filter((p) => p.distance > 1 && (p.from.length > 0 || p.plays.length > 0))).toEqual([]);
    expect(lists[0]!.map((p) => p.distance)).toEqual([1, 2]);
  });

  it("after a branch, with the lines of the other branches not counted", async () => {
    const story = `store flag = true

${MORPH}
scene start
  if flag then
    [[show portrait mia]]
    In one branch.
  else
    In another.
    Still there.
  end
  [[show portrait mia:face.smile]]
  After both.
  [[show portrait mia:face.other]]
  Later.
end
`;
    const t = await play(story, MIA);
    await t.lines(1);
    const written = writes(t.messages(), "portrait");
    expect(written.map((w) => [w.name, w.plays.length])).toEqual([["mia", 0], ["mia:face.smile", 1]]);
    const list = t.changes()[0]!;
    expect(list.map((p) => [p.name, p.distance])).toEqual([["mia:face.smile", 1], ["mia:face.other", 2]]);
    expect(list[0]).toEqual({ distance: 1, ...written[1]! });
  });

  it("from every picture that may stand there, when a picture before it depends on a condition", async () => {
    const listed: any[][] = [];
    for (const flag of [false, true]) {
      const t = await play(`store flag = ${flag}

${MORPH}
scene start
  [[show portrait mia]]
  Line one.
  if flag then
    [[show portrait mia:face.other]]
  end
  [[show portrait mia:face.smile]]
  Line two.
end
`, MIA);
      await t.lines(1);
      const written = writes(t.messages(), "portrait").at(-1)!;
      expect(written.plays).toEqual([expect.stringMatching(/^change /)]);
      listed.push(t.changes()[0]!.filter((p) => p.name === "mia:face.smile"));
      expect(listed.at(-1)).toHaveLength(2);
      expect(listed.at(-1)).toContainEqual({ distance: 1, ...written });
    }
    expect(listed[0]).toEqual(listed[1]);
  });

  it("from every picture that may stand there, when a condition hides it or shows the same picture", async () => {
    for (const write of ["hide portrait", "show portrait mia:face.smile"]) {
      const listed: any[][] = [];
      for (const flag of [false, true]) {
        const t = await play(`store flag = ${flag}

${MORPH}
scene start
  [[show portrait mia]]
  Line one.
  if flag then
    [[${write}]]
  end
  [[show portrait mia:face.smile]]
  Line two.
end
`, MIA);
        await t.lines(1);
        const list = t.changes()[0]!;
        expect(list).toContainEqual({ distance: 1, ...writes(t.messages(), "portrait").at(-1)! });
        listed.push(list);
      }
      expect(listed[0]).toEqual(listed[1]);
      expect(listed[0]!.map(({ plays }) => plays.length).sort()).toEqual([0, 1]);
    }
  });

  it("at rest, when the picture is hidden after it was shown for that line and may be shown again", async () => {
    const story = `store flag = true

${MORPH}
scene start
  [[show portrait mia]]
  Line one.
  [[show portrait mia:face.smile]]
  if flag then
    [[hide portrait]]
  end
  [[show portrait mia:face.smile]]
  Line two.
end
`;
    const t = await play(story, MIA);
    await t.lines(1);
    const written = writes(t.messages(), "portrait").slice(1);
    expect(written.map(({ plays }) => plays.length)).toEqual([1, 0]);
    expect(t.changes()[0]).toEqual(written.map((each) => ({ distance: 1, ...each })));
  });

  it("across the end of a scene, when one loaded scene follows it, and at rest when more than one can", async () => {
    const story = (end: string, start: string) => `define config.assets {
  load_distance = 0
  loading_min = 0
}

${MORPH}
scene start
${start}  [[show portrait mia]]
  Line one.
${end}end

scene Later
  [[show portrait mia:face.smile]]
  Line two.
  [[show portrait mia]]
  [[show backdrop hall]]
  Line three.
end

scene Other
  Elsewhere.
end
`;
    const listed = async (end: string, start = "") => {
      const t = await play(story(end, start), [...MIA, image("hall")]);
      await t.lines(0);
      const id = t.h.game.module.assets.runLoad([{ name: "Later" }]);
      await flushMicrotasks(100);
      expect(t.h.game.module.assets.isReady(id)).toBe(true);
      t.h.game.module.assets.onBeatSettled();
      const list = t.changes().at(-1)!.filter(({ name }) => name !== "hall");
      await t.lines(1);
      return { list, written: writes(t.messages(), "portrait")[1]! };
    };
    const single = await listed("  -> Later\n");
    expect(single.written.plays).toEqual([expect.stringMatching(/^change /)]);
    expect(single.list).toEqual([
      { distance: 1, ...single.written },
      { distance: 2, name: "mia", from: [], plays: [] },
    ]);
    const preloading = await listed("  -> Later\n", "  [[load Other]]\n");
    expect(preloading.list[0]).toEqual({ distance: 1, ...preloading.written });
    expect(preloading.written).toEqual(single.written);
    const several = await listed("  choose\n    + (a) On\n      -> Later\n    + (b) Off\n      -> Other\n  end\n");
    expect(several.list.length).toBeGreaterThan(0);
    expect(several.list.flatMap((p) => p.plays)).toEqual([]);
  });

  it("through a scene with no line of its own, and at rest when that scene can lead to more than one", async () => {
    const story = (onward: string) => `store flag = true

define config.assets {
  load_distance = 0
  loading_min = 0
}

${MORPH}
scene start
  [[show portrait mia]]
  Line one.
  -> Between
end

scene Between
  [[show backdrop hall]]
${onward}end

scene Later
  [[show portrait mia:face.smile]]
  Line two.
  [[show backdrop hall]]
  Line three.
end

scene Other
  [[show portrait mia:face.other]]
  Elsewhere.
  [[show backdrop hall]]
  Line three.
end
`;
    const listed = async (onward: string) => {
      const t = await play(story(onward), [...MIA, image("hall")]);
      await t.lines(0);
      t.h.game.module.assets.runLoad(["Between", "Later", "Other"].map((name) => ({ name })));
      await flushMicrotasks(100);
      t.h.game.module.assets.onBeatSettled();
      const list = t.changes().at(-1)!.filter(({ name }) => name !== "hall");
      await t.lines(1);
      return { list, written: writes(t.messages(), "portrait")[1]! };
    };
    const single = await listed("  -> Later\n");
    expect(single.written.plays).toEqual([expect.stringMatching(/^change /)]);
    expect(single.list).toEqual([{ distance: 1, ...single.written }]);
    const several = await listed("  if flag then\n    -> Later\n  end\n  -> Other\n");
    expect(several.list.map(({ name }) => name).sort()).toEqual(["mia:face.other", "mia:face.smile"]);
    expect(several.list.flatMap(({ plays }) => plays)).toEqual([]);
  });

  it("and at rest while previewing, where a line shows with no change played", async () => {
    const h = createHarness(CHANGES, lineOf(CHANGES, "Line one."), { assets: MIA });
    await h.ready;
    h.reset();
    h.game.module.assets.onBeatSettled();
    const listed = h.messages.filter((m) => m?.method === "assets/draw").flatMap((m) => m.params.pictures);
    expect(listed.map((p: any) => described(p.content)).filter((p: any) => p.from.length > 0 || p.plays.length > 0)).toEqual([]);
    expect(listed.map((p: any) => p.content.imageNames)).toContain("mia:face.smile");
  });

  it("and at a choice the options' pictures stay listed at rest", async () => {
    const story = `${MORPH}
scene start
  [[show portrait mia]]
  Pick a face:
  choose
    + (a) Smile
      [[show portrait mia:face.smile]]
      A smile.
      -> DONE
    + (b) Stay
      Nothing.
      -> DONE
  end
end
`;
    const t = await play(story, MIA);
    await t.lines(0);
    const lists = t.lists();
    expect(lists).toHaveLength(1);
    expect(lists[0]!.map((p) => described(p.content))).toEqual([{ name: "mia:face.smile", from: [], plays: [] }]);
  });
});

describe("a picture a style changes is listed with its change (#3806)", () => {
  const BOX = [image("ui_box", looks("shape", "dialogue", "action")), image("iris")];
  const story = (layout: string, start = "") => `define config.ui {
  layouts_initial = { "textbox" }
}

define character.iris {
  name = "IRIS"
}

${layout}

define style.box {
  image = "ui_box"
  (@showing(action)) { image = "ui_box:shape.action" }
}

${MORPH}
scene start
${start}  Line zero.
  The door opens.
end
`;
  const textbox = (boxes: string) => `screen textbox {
  textbox {
${boxes}    slot
  }
}`;
  const holder = (kind: string, template: string, held: string) => `layout feed {
  ${kind} {
    ${template} {
      box { image }
      ${held}
    }
  }
}`;

  async function boxes(source: string) {
    const t = await play(source, BOX);
    await t.lines(0);
    const ids: string[] = [];
    const visit = (element: any) => {
      if (element.name.split(" ").includes("box")) {
        ids.push(element.id);
      }
      element.children.forEach(visit);
    };
    visit((t.h.game.module.ui as any)._root);
    return {
      ids,
      async report(id: string, picture: string) {
        const from = t.messages().length;
        t.h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element: id, image: picture } } as any);
        await flushMicrotasks(20);
        return writes(t.messages().slice(from), "box");
      },
      listed() {
        const from = t.lists().length;
        t.h.game.module.assets.onBeatSettled();
        return t.lists().slice(from).flat().filter((p) => p.target === "box").map((p) => ({ distance: p.distance, ...described(p.content) }));
      },
    };
  }

  const places: Record<string, string> = {
    "in a screen": story(textbox("    box { image }\n")),
    "inside a stream": story(holder("stream", "template.dialogue", "text"), "  [[open feed]]\n  IRIS:\n    A word.\n"),
    "inside a cast": story(holder("cast", "template.actor", "face { image }"), "  [[open feed]]\n  [[show face iris]]\n"),
  };
  for (const [place, source] of Object.entries(places)) {
    it(`from the picture the element shows, ${place}`, async () => {
      const t = await boxes(source);
      expect(t.ids).toHaveLength(1);
      await t.report(t.ids[0]!, "ui_box");
      const listed = t.listed();
      const written = await t.report(t.ids[0]!, "ui_box:shape.action");
      expect(written).toHaveLength(1);
      expect(written[0]!.from).toHaveLength(1);
      expect(written[0]!.plays).toEqual([expect.stringMatching(/^change /)]);
      expect(listed).toEqual([{ distance: 1, ...written[0]! }]);
    });
  }

  it("once for each change, when two elements of one name show different pictures", async () => {
    const t = await boxes(story(textbox("    box { image }\n    box { image }\n")));
    expect(t.ids).toHaveLength(2);
    await t.report(t.ids[0]!, "ui_box");
    await t.report(t.ids[1]!, "ui_box:shape.action");
    const listed = t.listed();
    const written = [...(await t.report(t.ids[0]!, "ui_box:shape.action")), ...(await t.report(t.ids[1]!, "ui_box"))];
    expect(written.map(({ plays }) => plays.length)).toEqual([1, 1]);
    expect(listed).toEqual(written.map((change) => ({ distance: 1, ...change })));
  });

  it("at rest too, when one of two elements of a name shows no picture yet", async () => {
    const t = await boxes(story(textbox("    box { image }\n    box { image }\n")));
    await t.report(t.ids[0]!, "ui_box");
    const listed = t.listed();
    const written = [...(await t.report(t.ids[0]!, "ui_box:shape.action")), ...(await t.report(t.ids[1]!, "ui_box:shape.action"))];
    expect(written.map(({ plays }) => plays.length)).toEqual([1, 0]);
    for (const change of written) {
      expect(listed).toContainEqual({ distance: 1, ...change });
    }
  });
});

describe("in a scene the story diverts to, each line's pictures are ahead until that line shows (#3806)", () => {
  it("in the drawings and the files", async () => {
    const t = await play(`scene start
  Opening.
  -> Next
end

scene Next
  [[show portrait p1]]
  Line one.
  [[show portrait p2]]
  Line two.
end
`, ["p1", "p2"].map((name) => image(name)));
    await t.lines(2);
    const loaded = t
      .messages()
      .filter((m) => m?.method === "assets/prefetch" && m.params.replace !== undefined)
      .map((m) => `${m.params.priority}: ${m.params.items.map((item: any) => /(p[0-9])[.]svg/.exec(item.src)?.[1]).join(" ")}`);
    expect(loaded).toEqual(["1: p1", "3: p2", "1: p1", "2: p2", "1: p2", "2: "]);
    expect(t.lists().map((list) => list.map((p) => `${p.content.imageNames}@${p.distance}`).join(" ")).slice(1)).toEqual(["p2@1", ""]);
  });
});

describe("predictions and lists say how many lines the run had shown at the line they count from (#4073)", () => {
  const counts = (messages: any[]) =>
    messages
      .filter((m) => (m?.method === "assets/prefetch" && m.params.replace) || m?.method === "assets/draw")
      .map((m) => `${m.method === "assets/draw" ? "list" : "prediction"} ${m.params.linesShown}`);
  const story = `scene start
  Opening.
  Plain.
  -> Next
end

scene Next
  [[show portrait p1]]
  Line one.
  [[show portrait p2]]
  Line two.
end
`;

  it("one more for each line that shows text, and the line about to show at the entry to a scene", async () => {
    const t = await play(story, ["p1", "p2"].map((name) => image(name)));
    await t.lines(3);
    expect(counts(t.messages())).toEqual([
      "prediction 1",
      "list 1",
      "prediction 2",
      "list 2",
      "prediction 3",
      "prediction 3",
      "list 3",
      "prediction 4",
      "list 4",
    ]);
  });

  it("nothing in the stopped preview", async () => {
    const h = createHarness(story, lineOf(story, "Plain."), { assets: ["p1", "p2"].map((name) => image(name)) });
    await h.ready;
    await flushMicrotasks(10);
    const sent = counts(h.messages);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.filter((message) => !message.endsWith(" undefined"))).toEqual([]);
  });
});

describe("in a run of lines a stream reads ahead, the list starts at the line on screen (#3806)", () => {
  const RUN = `define character.raffles {
  name = "RAFFLES"
}

define character.bunny {
  name = "BUNNY"
}

scene start
  Opening.
  RAFFLES [left]:
    [[show portrait p1]]
    Left one.
  BUNNY [right]:
    [[show portrait p2]]
    Right one.
  RAFFLES [left]:
    [[show portrait p3]]
    Left two.
  BUNNY [right]:
    [[show portrait p4]]
    Right two.
  [[show portrait p5]]
  The door opens.
  [[show portrait p6]]
  It closes.
end
`;

  it("draws and loads the next line's picture first on every line of the run", async () => {
    const t = await play(RUN, ["p1", "p2", "p3", "p4", "p5", "p6"].map((name) => image(name)));
    await t.lines(8);
    expect(t.readAhead()).toBeGreaterThan(1);
    expect(t.lists().map((list) => list.map((p) => `${p.content.imageNames}@${p.distance}`).join(" "))).toEqual([
      "p1@1 p2@2 p3@3 p4@4 p5@5 p6@6",
      "p2@1 p3@2 p4@3 p5@4 p6@5",
      "p3@1 p4@2 p5@3 p6@4",
      "p4@1 p5@2 p6@3",
      "p5@1 p6@2",
      "p6@1",
      "",
    ]);
    const nearest = t
      .messages()
      .filter((m) => m?.method === "assets/prefetch" && m.params.priority === 1)
      .map((m) => m.params.items.map((item: any) => /(p[0-9])[.]svg/.exec(item.src)?.[1]).join(" "));
    expect(nearest.filter((name, index) => name !== "" && name !== nearest[index - 1])).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
  });

  it("loads the next line's picture first when the run goes on in another scene", async () => {
    const story = RUN.replace("  RAFFLES [left]:\n    [[show portrait p3]]", "  -> Next\nend\n\nscene Next\n  RAFFLES [left]:\n    [[show portrait p3]]");
    const t = await play(story, ["p1", "p2", "p3", "p4", "p5", "p6"].map((name) => image(name)));
    await t.lines(1);
    expect(t.readAhead()).toBeGreaterThan(1);
    const batches = t
      .messages()
      .filter((m) => m?.method === "assets/prefetch" && m.params.replace !== undefined)
      .map((m) => `${m.params.priority}: ${m.params.items.map((item: any) => /(p[0-9])[.]svg/.exec(item.src)?.[1]).join(" ")}`);
    expect(batches.slice(0, 6)).toEqual(["1: p1", "2: p2", "3: p3 p4 p5 p6", "1: p2", "2: p3 p4 p5 p6", "1: p3"]);
  });

  const branches: Record<string, [boolean, string]> = {
    "before a branch, with a line in the arm not taken": [
      false,
      "  [[show portrait p2]]\n  if flag then\n    Not taken.\n  else\n    BUNNY [right]:\n      Right one.\n  end\n",
    ],
    "in the arm taken, with a line in the other": [
      true,
      "  if flag then\n    [[show portrait p2]]\n  else\n    Not taken.\n  end\n  BUNNY [right]:\n    Right one.\n",
    ],
  };
  for (const [place, [flag, lines]] of Object.entries(branches)) {
    it(`with the picture the story showed ${place}`, async () => {
      const story = RUN.replace("scene start", `store flag = ${flag}\n\nscene start`).replace("  BUNNY [right]:\n    [[show portrait p2]]\n    Right one.\n", lines);
      const t = await play(story, ["p1", "p2", "p3", "p4", "p5", "p6"].map((name) => image(name)));
      await t.lines(2);
      expect(t.readAhead()).toBeGreaterThan(1);
      expect(t.lists()[1]!.map((p) => `${p.content.imageNames}@${p.distance}`).join(" ")).toBe("p2@1 p3@2 p4@3 p5@4 p6@5");
      const nearest = t
        .messages()
        .filter((m) => m?.method === "assets/prefetch" && m.params.priority === 1)
        .map((m) => m.params.items.map((item: any) => /(p[0-9])[.]svg/.exec(item.src)?.[1]).join(" "));
      expect(nearest).toContain("p2");
    });
  }

  it("with each picture at the size it reaches before the story replaces it, inside a branch", async () => {
    const story = RUN.replace("scene start\n", "define framing.close {\n  zoom = 2\n}\n\nstore flag = true\n\nscene start\n  if flag then\n").replace(
      "  It closes.\n",
      "  It closes.\n  end\n  [[animate portrait to close over 1s]]\n  It is shut.\n",
    );
    const t = await play(story, ["p1", "p2", "p3", "p4", "p5", "p6"].map((name) => image(name)));
    await t.lines(1);
    expect(t.readAhead()).toBeGreaterThan(1);
    expect(t.lists()[1]!.map((p) => `${p.content.imageNames}@${p.distance} ${p.zoom}`)).toEqual(["p2@1 1", "p3@2 1", "p4@3 1", "p5@4 1", "p6@5 2"]);
  });

  it("no further than predict_distance", async () => {
    const t = await play(`define config.assets {
  predict_distance = 2
}

${RUN}`, ["p1", "p2", "p3", "p4", "p5", "p6"].map((name) => image(name)));
    await t.lines(1);
    expect(t.readAhead()).toBeGreaterThan(2);
    expect(t.lists().map((list) => list.map((p) => `${p.content.imageNames}@${p.distance}`).join(" "))).toEqual(["p1@1 p2@2", "p2@1 p3@2", "p3@1 p4@2"]);
  });

  it("with the next line's change listed as that line draws it", async () => {
    const story = RUN.replace("scene start", `${MORPH}\nstore flag = false\n\nscene start`)
      .replace("[[show portrait p1]]", "[[show portrait mia]]")
      .replace("  BUNNY [right]:\n    [[show portrait p2]]", "  if flag then\n    [[show portrait mia:face.other]]\n  end\n  BUNNY [right]:\n    [[show portrait mia:face.smile]]");
    const t = await play(story, [...MIA, ...["p3", "p4", "p5", "p6"].map((name) => image(name))]);
    await t.lines(4);
    expect(t.readAhead()).toBeGreaterThan(1);
    const written = writes(t.messages(), "portrait").find(({ name }) => name === "mia:face.smile")!;
    expect(written.plays).toEqual([expect.stringMatching(/^change /)]);
    const list = t.changes()[1]!.filter(({ distance }) => distance === 1);
    expect(list).toContainEqual({ distance: 1, ...written });
    expect(list.map(({ name }) => name)).not.toContain("mia:face.other");
  });
});

describe("a cast keeps a picture for each character, and the list takes the next line's change from it (#3806)", () => {
  const story = (clear: string, lines: string) => `define character.iris {
  name = "IRIS"
}

define character.toby {
  name = "TOBY"
}

layout main {
  stage {
    cast {
      template.actor { portrait${clear} { image } }
    }
  }
}

${MORPH}
scene start
  IRIS:
    [[iris]]
    One.
${lines}  IRIS:
    [[iris:face.smile]]
    Three.
end
`;
  const between = {
    "another character": "  TOBY:\n    [[toby]]\n    Two.\n",
    "narration": "  They wait.\n",
    "nothing": "",
  };
  const cases = Object.entries(between).flatMap(([name, lines]) => ["", " #clear"].map((clear) => ({ name, lines, clear })));

  for (const { name, lines, clear } of cases) {
    it(`after ${name}${clear ? ", with #clear" : ""}`, async () => {
      const t = await play(story(clear, lines), [image("iris", looks("face", "calm", "smile")), image("toby", looks("face", "calm", "smile"))]);
      const clicks = lines ? 2 : 1;
      await t.lines(clicks);
      const written = writes(t.messages(), "portrait").at(-1)!;
      expect(written.name).toBe("iris:face.smile");
      expect(written.plays).toHaveLength(clear && lines ? 0 : 1);
      expect(t.changes()[clicks - 1]!.filter(({ distance }) => distance === 1)).toEqual([{ distance: 1, ...written }]);
    });
  }

  const directives: Record<string, { lines: string; plays: number; listed: number }> = {
    "a condition that shows another picture": { lines: "  if flag then\n    [[iris:face.other]]\n  end\n", plays: 1, listed: 2 },
    "another picture and then another character's": { lines: "  [[iris:face.other]]\n  [[toby]]\n", plays: 1, listed: 1 },
    "a hide of the target": { lines: "  [[hide portrait]]\n", plays: 0, listed: 1 },
    "a hide of the character": { lines: "  [[hide iris]]\n", plays: 0, listed: 1 },
    "a hide of another character": { lines: "  [[hide toby]]\n", plays: 1, listed: 1 },
    "another picture and then a hide of the character": { lines: "  [[iris:face.other]]\n  [[hide iris]]\n", plays: 0, listed: 1 },
    "the same picture and then a hide of the character": { lines: "  [[iris:face.smile]]\n  [[hide iris]]\n", plays: 0, listed: 2 },
  };
  for (const [name, { lines, plays, listed }] of Object.entries(directives)) {
    it(`after ${name}`, async () => {
      const t = await play(`store flag = true\n\n${story("", lines)}`, [image("iris", looks("face", "calm", "smile")), image("toby", looks("face", "calm", "smile"))]);
      await t.lines(1);
      const smiles = (changes: ReturnType<typeof described>[]) => changes.filter(({ name }) => name === "iris:face.smile");
      const written = smiles(writes(t.messages(), "portrait")).at(-1)!;
      expect(written.plays).toHaveLength(plays);
      expect(smiles(t.changes()[0]!)).toHaveLength(listed);
      expect(smiles(t.changes()[0]!)).toContainEqual({ distance: 1, ...written });
    });
  }

  const layouts: Record<string, { layout: string; again: string; open?: string }> = {
    "in the second cast of a layout": {
      again: "toby",
      layout: `layout main {
  stage {
    cast { template.left #speaker=iris { portrait { image } } }
    cast { template.right #speaker=toby { portrait { image } } }
  }
}`,
    },
    "in the cast of a second layout": {
      again: "toby",
      open: "  [[open side]]\n",
      layout: `layout main {
  stage {
    cast { template.left #speaker=iris { portrait { image } } }
  }
}

layout side {
  stage {
    cast { template.right #speaker=toby { portrait { image } } }
  }
}`,
    },
    "in a cast and in an element of the same name beside it": {
      again: "iris",
      layout: `layout main {
  stage {
    portrait { image }
    cast { template.actor { portrait { image } } }
  }
}`,
    },
  };
  for (const [place, { layout, again, open = "" }] of Object.entries(layouts)) {
    it(place, async () => {
      const own = story("", "  TOBY:\n    [[toby]]\n    Two.\n")
        .replace(/layout main [^]*?\n}\n/, () => `${layout}\n`)
        .replace("scene start\n", `scene start\n${open}`)
        .replace("  IRIS:\n    [[iris:face.smile]]", `  ${again.toUpperCase()}:\n    [[${again}:face.smile]]`);
      const t = await play(own, [image("iris", looks("face", "calm", "smile")), image("toby", looks("face", "calm", "smile"))]);
      await t.lines(2);
      const written = writes(t.messages(), "portrait").filter(({ name }) => name === `${again}:face.smile`);
      expect(written).toHaveLength(place.includes("beside") ? 2 : 1);
      expect(written.map(({ plays }) => plays.length)).toContain(1);
      const listed = t.changes().at(-2)!.filter(({ name }) => name === `${again}:face.smile`);
      expect(listed).toHaveLength(written.length);
      for (const each of written) {
        expect(listed).toContainEqual({ distance: 1, ...each });
      }
    });
  }
});
