import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import {
  createHarness,
  flushMicrotasks,
  type UIHarness,
} from "./harness/uiTestHarness";
import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { callInStory } from "../harness/gameUnderTest";

const PRESENCE = "data-presence";

const NO_BOX = `override config.ui {
  layouts_initial = { }
}
`;

const lines = (style: string) => `${NO_BOX}
${style}

replace layout main {
  content.said #kind=dialogue #clear {
    text
  }
  content.told #kind=action #clear {
    text
  }
}
`;

const FADING = `override style.main {
  (>> said) {
    opacity = 1
    (@initial) { opacity = 0 }
    (@show) { transition_duration = "280ms" }
    (@hide) { opacity = 0 }
  }
}`;

const playing = (game: Game) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" &&
    Array.isArray(m.params?.messages)
      ? wire(m.params.messages)
      : [m],
  );

const touching = (h: UIHarness, id: string) =>
  wire(h.messages).filter(
    (m: any) =>
      (m?.method === "ui/create" || m?.method === "ui/update") &&
      m.params?.element === id,
  );

const displayOf = (h: UIHarness, id: string) => {
  let display: string | null | undefined;
  for (const m of touching(h, id)) {
    if (m.params.style && "display" in m.params.style) {
      display = m.params.style.display;
    }
  }
  return display;
};

const presenceOf = (h: UIHarness, id: string) => {
  let presence: string | null | undefined;
  for (const m of touching(h, id)) {
    if (m.params.attributes && PRESENCE in m.params.attributes) {
      presence = m.params.attributes[PRESENCE];
    }
  }
  return presence;
};

const motions = (h: UIHarness) =>
  wire(h.messages)
    .filter((m: any) => m?.method === "ui/presence")
    .flatMap((m: any) => m.params.effects);

const destroyed = (h: UIHarness, id: string) =>
  wire(h.messages).filter(
    (m: any) => m?.method === "ui/destroy" && m.params?.element === id,
  );

const textWrites = (h: UIHarness, target: string) =>
  wire(h.messages).filter(
    (m: any) => m?.method === "ui/write-text" && m.params?.target === target,
  );

async function play(h: UIHarness, beat: Record<string, unknown>) {
  const coordinator = new Coordinator(h.game, { end: 0, ...beat } as any);
  for (let i = 0; i < 10; i += 1) {
    await flushMicrotasks(10);
    (coordinator as any)._onTick?.(100);
  }
  await flushMicrotasks(20);
  return coordinator;
}

async function settle(h: UIHarness) {
  h.releasePresence();
  await flushMicrotasks(30);
}

const harness = (source: string, opts: { live?: boolean; holdExits?: boolean } = {}) =>
  createHarness(source, 0, {
    reactive: true,
    autoOpenAll: false,
    holdPresence: true,
    holdExits: opts.holdExits,
    beforeConnect: opts.live === false ? undefined : playing,
  });

const dialogueLine = { text: { dialogue: [{ text: "Hi." }] } };
const actionLine = { text: { action: [{ text: "Then." }] } };

describe("an element that gains its content (#2733)", () => {
  test("appears with its @initial look and is asked to play its arrival", async () => {
    const h = harness(lines(FADING));
    await h.ready;
    const [dialogue] = h.game.module.ui.findIds("dialogue");
    h.reset();
    await play(h, dialogueLine);
    const shown = touching(h, dialogue!).find(
      (m: any) => m.params.style && "display" in m.params.style && m.params.style.display === null,
    );
    expect(shown?.params.attributes?.[PRESENCE]).toBe("initial");
    expect(motions(h)).toEqual([{ element: dialogue, presence: "show" }]);
  });

  test("is asked to play its arrival when a style of its layout holds an @initial", async () => {
    const h = harness(lines(`override style.main {
  (>> told) {
    (@initial) { opacity = 0 }
  }
}`));
    await h.ready;
    const [dialogue] = h.game.module.ui.findIds("dialogue");
    h.reset();
    await play(h, dialogueLine);
    expect(presenceOf(h, dialogue!)).toBe("initial");
    expect(motions(h)).toEqual([{ element: dialogue, presence: "show" }]);
  });

  test("plays no arrival when only a style no element of its layout is named for holds an @initial", async () => {
    const h = harness(lines(`override style.stage {
  (>> portrait) {
    (@initial) { opacity = 0 }
  }
}`));
    await h.ready;
    const [dialogue] = h.game.module.ui.findIds("dialogue");
    h.reset();
    await play(h, dialogueLine);
    expect(presenceOf(h, dialogue!)).toBeUndefined();
    expect(motions(h)).toEqual([]);
  });

  test("plays no arrival when no style has an @initial or @show", async () => {
    const h = harness(lines(`override style.main {
  (>> said) {
    (@hide) { opacity = 0 }
  }
}`));
    await h.ready;
    const [dialogue] = h.game.module.ui.findIds("dialogue");
    h.reset();
    await play(h, dialogueLine);
    expect(displayOf(h, dialogue!)).toBeNull();
    expect(presenceOf(h, dialogue!)).toBeUndefined();
    expect(motions(h)).toEqual([]);
  });
});

describe("an element that loses its content (#2733)", () => {
  test("stays on screen until the renderer reports its motion ended", async () => {
    const h = harness(lines(FADING));
    await h.ready;
    const [dialogue] = h.game.module.ui.findIds("dialogue");
    await play(h, dialogueLine);
    await settle(h);
    h.reset();
    await play(h, actionLine);
    expect(motions(h)).toContainEqual({ element: dialogue, presence: "hide", lifts: true });
    expect(displayOf(h, dialogue!)).toBeUndefined();
    expect(textWrites(h, "dialogue")).toEqual([]);
    await settle(h);
    expect(displayOf(h, dialogue!)).toBe("none");
    expect(presenceOf(h, dialogue!)).toBeNull();
    expect(textWrites(h, "dialogue").at(-1)?.params).toMatchObject({
      instructions: [],
      elements: [dialogue],
    });
  });

  test("is removed at once when only a style no element of its layout is named for holds an @hide", async () => {
    const h = harness(lines(`override style.stage {
  (>> portrait) {
    (@hide) { opacity = 0 }
  }
}`));
    await h.ready;
    const [dialogue] = h.game.module.ui.findIds("dialogue");
    await play(h, dialogueLine);
    await settle(h);
    h.reset();
    await play(h, actionLine);
    expect(displayOf(h, dialogue!)).toBe("none");
    expect(motions(h).filter((m: any) => m.presence === "hide")).toEqual([]);
  });

  test("is asked to play its departure when a style of its layout holds an @hide", async () => {
    const h = harness(lines(`override style.main {
  (>> told) {
    (@hide) { opacity = 0 }
  }
}`));
    await h.ready;
    const [dialogue] = h.game.module.ui.findIds("dialogue");
    await play(h, dialogueLine);
    await settle(h);
    h.reset();
    await play(h, actionLine);
    expect(motions(h)).toContainEqual({ element: dialogue, presence: "hide", lifts: true });
    expect(displayOf(h, dialogue!)).toBeUndefined();
    await settle(h);
    expect(displayOf(h, dialogue!)).toBe("none");
  });

  test("is removed at once when no style has an @hide", async () => {
    const h = harness(lines(`override style.main {
  (>> said) {
    (@initial) { opacity = 0 }
  }
}`));
    await h.ready;
    const [dialogue] = h.game.module.ui.findIds("dialogue");
    await play(h, dialogueLine);
    await settle(h);
    h.reset();
    await play(h, actionLine);
    expect(displayOf(h, dialogue!)).toBe("none");
    expect(motions(h).filter((m: any) => m.presence === "hide")).toEqual([]);
  });

  test("keeps its place when the next line writes to it, even when its style has no @hide", async () => {
    const h = harness(lines(`override style.main {
  (>> said) {
    (@initial) { opacity = 0 }
    (@show) { transition_duration = "280ms" }
  }
}`));
    await h.ready;
    const [dialogue] = h.game.module.ui.findIds("dialogue");
    await play(h, dialogueLine);
    await settle(h);
    h.reset();
    await play(h, { text: { dialogue: [{ text: "Again." }] } });
    expect(motions(h)).toEqual([]);
    expect(displayOf(h, dialogue!)).toBeNull();
    expect(presenceOf(h, dialogue!)).toBeUndefined();
  });

  test("keeps its place when the next line writes to it, with its content replaced", async () => {
    const h = harness(lines(FADING));
    await h.ready;
    const [dialogue] = h.game.module.ui.findIds("dialogue");
    await play(h, dialogueLine);
    await settle(h);
    h.reset();
    await play(h, { text: { dialogue: [{ text: "Again." }] } });
    expect(motions(h)).toEqual([]);
    expect(displayOf(h, dialogue!)).toBeNull();
    expect(presenceOf(h, dialogue!)).toBeUndefined();
    expect(textWrites(h, "dialogue").at(-1)?.params.instructions[0].text).toBe("Again.");
  });
});

describe("a picture element that gains or loses its picture (#2733)", () => {
  const PICTURE = `${NO_BOX}
define image.SPRITE {
  src = "https://example.com/hero.png"
}

override style.stage {
  (>> portrait) {
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

replace layout stage {
  portrait #clear {
    image
  }
}

scene start
  [[show portrait SPRITE]]
end
`;

  test("arrives from its @initial look and stays until its @hide ends", async () => {
    const h = harness(PICTURE);
    await h.ready;
    h.jumpToFlow("start");
    const beat = h.nextBeat();
    const ui = h.game.module.ui;
    ui.setMotion(true);
    h.reset();
    await ui.image.write("portrait", beat!.image!["portrait"]! as any, false);
    const [portrait] = ui.findIds("portrait");
    expect(presenceOf(h, portrait!)).toBe("initial");
    expect(motions(h)).toEqual([{ element: portrait, presence: "show" }]);
    await settle(h);
    h.reset();
    void ui.image.clear("portrait");
    await flushMicrotasks(10);
    expect(motions(h)).toEqual([{ element: portrait, presence: "hide", lifts: true }]);
    expect(displayOf(h, portrait!)).toBeUndefined();
    await settle(h);
    expect(displayOf(h, portrait!)).toBe("none");
    expect(presenceOf(h, portrait!)).toBeNull();
    const cleared = wire(h.messages).filter((m: any) => m?.method === "ui/write-image");
    expect(cleared.at(-1)?.params).toMatchObject({ instructions: [], elements: [portrait] });
  });
});

describe("a picture hidden by a hide instruction (#2733)", () => {
  const HIDDEN = `${NO_BOX}
define image.SPRITE {
  src = "https://example.com/hero.png"
}

define image.OTHER {
  src = "https://example.com/other.png"
}

override style.stage {
  (>> portrait) {
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

replace layout stage {
  portrait #clear {
    image
  }
}

scene reveal
  [[show portrait SPRITE]]
end

scene conceal
  [[hide portrait]]
end

scene replace
  [[show portrait OTHER]]
  [[hide portrait]]
end

scene fade
  [[hide portrait with fadeout]]
end

scene slow
  [[hide portrait over 0.6s]]
end

scene late
  [[hide portrait after 0.2s over 0.6s]]
end
`;

  const shown = async (opts: { holdExits?: boolean } = {}) => {
    const h = harness(HIDDEN, opts);
    await h.ready;
    const ui = h.game.module.ui;
    ui.setMotion(true);
    h.jumpToFlow("reveal");
    await ui.image.write("portrait", h.nextBeat()!.image!["portrait"]! as any, false);
    await settle(h);
    h.reset();
    return h;
  };

  test("plays @hide, then writes the hide and removes the element", async () => {
    const h = await shown();
    const ui = h.game.module.ui;
    const [portrait] = ui.findIds("portrait");
    h.jumpToFlow("conceal");
    const hide = h.nextBeat()!.image!["portrait"]!;
    await ui.image.write("portrait", hide as any, false);
    await flushMicrotasks(10);
    expect(motions(h)).toEqual([{ element: portrait, presence: "hide", lifts: true }]);
    const writes = () => wire(h.messages).filter((m: any) => m?.method === "ui/write-image");
    expect(writes()).toEqual([]);
    await settle(h);
    expect(displayOf(h, portrait!)).toBe("none");
    expect(writes().at(-1)?.params).toMatchObject({ elements: [portrait] });
    expect(writes().at(-1)?.params.instructions[0].control).toBe("hide");
  });

  test.each([
    ["conceal", []],
    ["replace", ["OTHER"]],
  ])("shown again while the hide of `%s` plays, it returns and that hide is never written (#4947)", async (hides, before) => {
    const h = await shown();
    const ui = h.game.module.ui;
    const [portrait] = ui.findIds("portrait");
    h.jumpToFlow(hides);
    await ui.image.write("portrait", h.nextBeat()!.image!["portrait"]! as any, false);
    await flushMicrotasks(10);
    expect(motions(h)).toEqual([{ element: portrait, presence: "hide", lifts: true }]);
    h.reset();
    h.jumpToFlow("reveal");
    await ui.image.write("portrait", h.nextBeat()!.image!["portrait"]! as any, false);
    await flushMicrotasks(10);
    expect(motions(h)).toEqual([{ element: portrait, presence: "show", returns: true }]);
    const instructions = wire(h.messages)
      .filter((m: any) => m?.method === "ui/write-image")
      .flatMap((m: any) => m.params.instructions);
    expect(instructions.map(({ control, content }: any) => [control, content?.imageNames])).toEqual(
      [...before, "SPRITE"].map((picture) => ["show", picture]),
    );
    await settle(h);
    expect(displayOf(h, portrait!)).not.toBe("none");
  });

  test("with a with clause, plays the clause and not the block", async () => {
    const h = await shown();
    const ui = h.game.module.ui;
    h.jumpToFlow("fade");
    await ui.image.write("portrait", h.nextBeat()!.image!["portrait"]! as any, false);
    await flushMicrotasks(10);
    expect(motions(h)).toEqual([]);
  });

  const written = (h: UIHarness) => wire(h.messages).filter((m: any) => m?.method === "ui/write-image");

  const write = async (h: UIHarness, scene: string) => {
    h.reset();
    h.jumpToFlow(scene);
    void h.game.module.ui.image.write("portrait", h.nextBeat()!.image!["portrait"]! as any, false);
    await flushMicrotasks(10);
  };

  test.each(["fade", "slow", "late"])("shown again while the clause of the hide in `%s` still plays, it returns and never takes its @initial look (#4959)", async (hides) => {
    const h = await shown({ holdExits: true });
    const [portrait] = h.game.module.ui.findIds("portrait");
    await write(h, hides);
    expect(motions(h)).toEqual([]);
    await write(h, "reveal");
    expect(motions(h)).toEqual([{ element: portrait, presence: "show", returns: true }]);
    expect(written(h).map(({ params }: any) => params.returns)).toEqual([[portrait]]);
    expect(presenceOf(h, portrait!)).toBeUndefined();
    await settle(h);
    expect(displayOf(h, portrait!)).not.toBe("none");
  });

  test("once it has returned and gone by its @hide, it arrives anew though the first hide has not reported its end (#4959)", async () => {
    const h = await shown({ holdExits: true });
    const [portrait] = h.game.module.ui.findIds("portrait");
    await write(h, "slow");
    await write(h, "reveal");
    await settle(h);
    await write(h, "conceal");
    await settle(h);
    expect(displayOf(h, portrait!)).toBe("none");
    await write(h, "reveal");
    expect(motions(h)).toEqual([{ element: portrait, presence: "show" }]);
    expect(written(h).map(({ params }: any) => params.returns)).toEqual([undefined]);
    expect(presenceOf(h, portrait!)).toBe("initial");
  });

  test("a picture hidden with a with clause arrives again when shown", async () => {
    const h = await shown();
    const ui = h.game.module.ui;
    const [portrait] = ui.findIds("portrait");
    h.jumpToFlow("fade");
    await ui.image.write("portrait", h.nextBeat()!.image!["portrait"]! as any, false);
    await flushMicrotasks(10);
    h.jumpToFlow("reveal");
    await ui.image.write("portrait", h.nextBeat()!.image!["portrait"]! as any, false);
    await flushMicrotasks(10);
    expect(motions(h)).toEqual([{ element: portrait, presence: "show" }]);
  });
});

describe("a target that holds text and a picture (#2733)", () => {
  test("gaining a picture while its line arrives keeps the arrival running", async () => {
    const h = harness(`${NO_BOX}
define image.SPRITE {
  src = "https://example.com/hero.png"
}

${FADING}

replace layout main {
  content.said #kind=dialogue #clear {
    text
    image
  }
}

scene picture
  [[show dialogue SPRITE]]
end
`);
    await h.ready;
    const ui = h.game.module.ui;
    const [dialogue] = ui.findIds("dialogue");
    h.jumpToFlow("picture");
    const picture = h.nextBeat()!.image!["dialogue"]!;
    ui.setMotion(true);
    h.reset();
    void ui.text.change("line write", "dialogue", [{ text: "A caption." }] as any, false);
    void ui.image.write("dialogue", picture as any, false);
    await flushMicrotasks(10);
    expect(motions(h)).toEqual([{ element: dialogue, presence: "show" }]);
    expect(presenceOf(h, dialogue!)).toBe("initial");
  });

  test("clearing only its line keeps it on screen with its picture", async () => {
    const h = harness(`${NO_BOX}
define image.SPRITE {
  src = "https://example.com/hero.png"
}

${FADING}

replace layout main {
  content.said #kind=dialogue #clear {
    text
    image
  }
}

scene picture
  [[show dialogue SPRITE]]
end
`);
    await h.ready;
    const ui = h.game.module.ui;
    const [dialogue] = ui.findIds("dialogue");
    ui.setMotion(true);
    h.jumpToFlow("picture");
    await ui.image.write("dialogue", h.nextBeat()!.image!["dialogue"]! as any, false);
    await ui.text.change("line write", "dialogue", [{ text: "A caption." }] as any, false);
    await settle(h);
    h.reset();
    await ui.text.change("line replace", ["dialogue"]);
    await flushMicrotasks(10);
    expect(displayOf(h, dialogue!)).toBeUndefined();
    expect(motions(h)).toEqual([]);
    expect(textWrites(h, "dialogue").at(-1)?.params.instructions).toEqual([]);
  });

  test("a picture replacing a leaving line clears the line and keeps the target", async () => {
    const h = harness(`${NO_BOX}
define image.SPRITE {
  src = "https://example.com/hero.png"
}

${FADING}

replace layout main {
  content.said #kind=dialogue #clear {
    text
    image
  }
}

scene picture
  [[show dialogue SPRITE]]
end
`);
    await h.ready;
    const [dialogue] = h.game.module.ui.findIds("dialogue");
    await play(h, dialogueLine);
    await settle(h);
    h.jumpToFlow("picture");
    const beat = h.nextBeat()!;
    h.reset();
    await play(h, { image: beat.image });
    expect(motions(h).filter((m: any) => m.presence === "hide")).toEqual([]);
    expect(displayOf(h, dialogue!)).not.toBe("none");
    expect(textWrites(h, "dialogue").at(-1)?.params).toMatchObject({
      instructions: [],
      elements: [dialogue],
    });
  });
});

describe("a beat displayed instantly shows no motion (#2733)", () => {
  test("in the editor preview on a line", async () => {
    const h = harness(lines(FADING), { live: false });
    await h.ready;
    expect(h.game.context.system.previewing).toBeTruthy();
    h.reset();
    await play(h, dialogueLine);
    await play(h, actionLine);
    expect(motions(h)).toEqual([]);
    const [dialogue] = h.game.module.ui.findIds("dialogue");
    expect(presenceOf(h, dialogue!)).toBeUndefined();
    expect(displayOf(h, dialogue!)).toBe("none");
  });

  test("after a step back or a loaded save", async () => {
    const h = harness(lines(FADING));
    await h.ready;
    h.reset();
    new Coordinator(h.game, { end: 0, ...dialogueLine } as any, { settled: "restored" });
    await flushMicrotasks(30);
    const [dialogue] = h.game.module.ui.findIds("dialogue");
    expect(displayOf(h, dialogue!)).toBeNull();
    expect(presenceOf(h, dialogue!)).toBeUndefined();
    expect(motions(h)).toEqual([]);
  });

  test("when a click shows the whole line, which ends the arrival at once", async () => {
    const h = harness(lines(FADING));
    await h.ready;
    const [dialogue] = h.game.module.ui.findIds("dialogue");
    const coordinator = await play(h, { ...dialogueLine, text: { dialogue: [{ text: "A long line." }] } });
    expect(presenceOf(h, dialogue!)).toBe("initial");
    h.reset();
    (coordinator as any)._finishedExecution = false;
    (coordinator as any)._startedExecution = true;
    (coordinator as any)._interacted = true;
    coordinator.onUpdate({ deltaMS: 0 } as Clock);
    await flushMicrotasks(30);
    expect(motions(h)).toEqual([]);
    expect(presenceOf(h, dialogue!)).toBeNull();
    expect(displayOf(h, dialogue!)).toBeNull();
  });
});

describe("an if branch that is added or removed (#2733)", () => {
  const BRANCH = `${NO_BOX}
store shown = false

override style.main {
  (>> ribbon) {
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

replace layout main {
  if shown then
    ribbon {
      text "!"
    }
  end
}
`;

  const refresh = (h: UIHarness, shown: boolean) => {
    setGlobal(h.game.vm, "shown", shown);
    h.game.module.ui.setMotion(true);
    h.game.module.ui.refreshLayouts();
  };

  test("arrives from its @initial look and stays until its @hide ends", async () => {
    const h = harness(BRANCH);
    await h.ready;
    h.reset();
    refresh(h, true);
    await flushMicrotasks(10);
    const [ribbon] = h.game.module.ui.findIds("ribbon");
    expect(presenceOf(h, ribbon!)).toBe("initial");
    expect(motions(h)).toEqual([{ element: ribbon, presence: "show" }]);
    await settle(h);
    h.reset();
    refresh(h, false);
    await flushMicrotasks(10);
    expect(motions(h)).toEqual([{ element: ribbon, presence: "hide", lifts: true, removed: true }]);
    expect(destroyed(h, ribbon!)).toEqual([]);
    expect(h.game.module.ui.findIds("ribbon")).toEqual([]);
    await settle(h);
    expect(destroyed(h, ribbon!)).toHaveLength(1);
  });

  test("changes at once when motion is off", async () => {
    const h = harness(BRANCH);
    await h.ready;
    h.reset();
    setGlobal(h.game.vm, "shown", true);
    h.game.module.ui.setMotion(false);
    h.game.module.ui.refreshLayouts();
    await flushMicrotasks(10);
    const [ribbon] = h.game.module.ui.findIds("ribbon");
    expect(presenceOf(h, ribbon!)).toBeUndefined();
    setGlobal(h.game.vm, "shown", false);
    h.game.module.ui.refreshLayouts();
    await flushMicrotasks(10);
    expect(destroyed(h, ribbon!)).toHaveLength(1);
    expect(motions(h)).toEqual([]);
  });
});

describe("a for iteration or a match arm that is added or removed (#2733)", () => {
  const FADING_ITEM = `override style.item {
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}`;

  const moving = (h: UIHarness) => {
    h.game.module.ui.setMotion(true);
    h.game.module.ui.refreshLayouts();
  };

  test("only the new iteration arrives, and a dropped one stays until its @hide ends", async () => {
    const h = harness(`${NO_BOX}
store items = {1}

function grow()
  items = {1, 2}
end

function shrink()
  items = {1}
end

${FADING_ITEM}

replace layout main {
  for n in items do
    item {
      text "{n}"
    }
  end
}
`);
    await h.ready;
    const [first] = h.game.module.ui.findIds("item");
    h.reset();
    callInStory(h.game, "grow");
    moving(h);
    await flushMicrotasks(10);
    const added = h.game.module.ui.findIds("item").filter((id) => id !== first);
    expect(added).toHaveLength(1);
    expect(motions(h)).toEqual([{ element: added[0], presence: "show" }]);
    await settle(h);
    h.reset();
    callInStory(h.game, "shrink");
    moving(h);
    await flushMicrotasks(10);
    expect(motions(h)).toEqual([{ element: added[0], presence: "hide", lifts: true, removed: true }]);
    expect(destroyed(h, added[0]!)).toEqual([]);
    expect(h.game.module.ui.findIds("item")).toEqual([first]);
    await settle(h);
    expect(destroyed(h, added[0]!)).toHaveLength(1);
  });

  test("a match arm leaves and the matching arm arrives", async () => {
    const h = harness(`${NO_BOX}
store mood = "calm"

${FADING_ITEM}

replace layout main {
  match mood do
  case "calm"
    item {
      text "Calm"
    }
  case "angry"
    item {
      text "Angry"
    }
  end
}
`);
    await h.ready;
    const [calm] = h.game.module.ui.findIds("item");
    h.reset();
    setGlobal(h.game.vm, "mood", "angry");
    moving(h);
    await flushMicrotasks(10);
    const [angry] = h.game.module.ui.findIds("item");
    expect(angry).not.toBe(calm);
    expect(motions(h)).toEqual([
      { element: calm, presence: "hide", lifts: true, removed: true },
      { element: angry, presence: "show" },
    ]);
    expect(presenceOf(h, angry!)).toBe("initial");
    expect(destroyed(h, calm!)).toEqual([]);
    await settle(h);
    expect(destroyed(h, calm!)).toHaveLength(1);
  });
});

describe("a layout that opens or closes (#2733)", () => {
  const MENU = `${NO_BOX}
define style.menu {
  (>> panel) {
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

layout menu {
  panel {
    text "Menu"
  }
}
`;

  const animations = (h: UIHarness) =>
    wire(h.messages).filter((m: any) => m?.method === "ui/animate");

  test("with no with clause, plays the blocks in place of the built-in show and hide", async () => {
    const h = harness(MENU);
    await h.ready;
    const ui = h.game.module.ui;
    ui.setMotion(true);
    h.reset();
    await ui.openLayout("menu");
    await flushMicrotasks(10);
    const root = (ui as any)._mountedLayouts.get("menu").element.id;
    expect(presenceOf(h, root)).toBe("initial");
    expect(motions(h)).toEqual([{ element: root, presence: "show" }]);
    expect(animations(h)).toEqual([]);
    await settle(h);
    h.reset();
    await ui.closeLayout("menu");
    await flushMicrotasks(10);
    expect(motions(h)).toEqual([{ element: root, presence: "hide", lifts: true, removed: true }]);
    expect(destroyed(h, root)).toEqual([]);
    expect((ui as any)._mountedLayouts.has("menu")).toBe(false);
    await settle(h);
    expect(destroyed(h, root)).toHaveLength(1);
  });

  test("with a with clause, plays the clause's animation beside the blocks", async () => {
    const h = harness(MENU);
    await h.ready;
    const ui = h.game.module.ui;
    ui.setMotion(true);
    h.reset();
    await ui.openLayout("menu", [{ with: "shake" }]);
    await flushMicrotasks(10);
    const root = (ui as any)._mountedLayouts.get("menu").element.id;
    expect(animations(h)).toHaveLength(1);
    expect(motions(h)).toEqual([{ element: root, presence: "show" }]);
    await settle(h);
    h.reset();
    await ui.closeLayout("menu", [{ with: "shake" }]);
    await flushMicrotasks(10);
    expect(animations(h)).toHaveLength(1);
    expect(motions(h)).toEqual([{ element: root, presence: "hide", lifts: true, removed: true }]);
    await settle(h);
    expect(destroyed(h, root)).toHaveLength(1);
  });

  test("with a using clause, plays the transition and not the blocks", async () => {
    const h = harness(MENU);
    await h.ready;
    const ui = h.game.module.ui;
    ui.setMotion(true);
    h.reset();
    await ui.openLayout("menu", [{ using: "fade" }]);
    await flushMicrotasks(10);
    const root = (ui as any)._mountedLayouts.get("menu").element.id;
    expect(animations(h)).toHaveLength(1);
    expect(motions(h)).toEqual([]);
    expect(presenceOf(h, root)).toBeUndefined();
    h.reset();
    await ui.closeLayout("menu", [{ using: "fade" }]);
    await flushMicrotasks(10);
    expect(animations(h)).toHaveLength(1);
    expect(motions(h)).toEqual([]);
    expect(destroyed(h, root)).toHaveLength(1);
  });

  describe("in an outer layout with elements of its own", () => {
    const OUTER = `${NO_BOX}
define style.menu {
  (>> banner) {
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

layout menu {
  banner { text "Banner" }
  slot { home | options }
}

layout home {
  home_page { text "Home" }
}

layout options {
  options_page { text "Options" }
}
`;

    test("the outer layout's elements arrive when it opens and leave when it closes", async () => {
      const h = harness(OUTER);
      await h.ready;
      const ui = h.game.module.ui;
      ui.setMotion(true);
      h.reset();
      await ui.openLayout("home");
      await flushMicrotasks(10);
      const frame = (ui as any)._mountedLayouts.get("menu").element.id;
      expect(presenceOf(h, frame)).toBe("initial");
      expect(motions(h)).toEqual([{ element: frame, presence: "show" }]);
      await settle(h);
      h.reset();
      await ui.closeLayout("menu");
      await flushMicrotasks(10);
      expect(motions(h)).toEqual([{ element: frame, presence: "hide", lifts: true, removed: true }]);
      expect(destroyed(h, frame)).toEqual([]);
      expect((ui as any)._mountedLayouts.has("menu")).toBe(false);
      await settle(h);
      expect(destroyed(h, frame)).toHaveLength(1);
    });

    test("an open inside it that swaps its layouts moves only the layouts at its slot", async () => {
      const h = harness(`${OUTER}
define style.home {
  (>> home_page) {
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}

define style.options {
  (>> options_page) {
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
}
`);
      await h.ready;
      const ui = h.game.module.ui;
      ui.setMotion(true);
      await ui.openLayout("home");
      await flushMicrotasks(10);
      await settle(h);
      const frame = (ui as any)._mountedLayouts.get("menu").element.id;
      const home = (ui as any)._mountedLayouts.get("menu/home").element.id;
      h.reset();
      await ui.applyLayoutInstructions([{ control: "open", name: "menu", to: ["options"] }], false);
      await flushMicrotasks(10);
      const options = (ui as any)._mountedLayouts.get("menu/options").element.id;
      expect(motions(h)).toEqual(
        expect.arrayContaining([
          { element: home, presence: "hide", lifts: true, removed: true },
          { element: options, presence: "show" },
        ]),
      );
      expect(motions(h)).toHaveLength(2);
      expect(presenceOf(h, options)).toBe("initial");
      await settle(h);
      expect(destroyed(h, home)).toHaveLength(1);
      expect(destroyed(h, frame)).toEqual([]);
    });

    test("a text target in its body arrives with its line and leaves when the line moves on", async () => {
      const h = harness(`${NO_BOX}
${FADING.replace("style.main", "style.stage")}

replace layout stage {
  content.said #kind=dialogue #clear { text }
  content.told #kind=action #clear { text }
  slot { scene_layout }
}

layout scene_layout {
  backdrop
}
`);
      await h.ready;
      const ui = h.game.module.ui;
      await play(h, {
        layout: [{ control: "open", name: "stage" }],
      });
      await settle(h);
      const [dialogue] = ui.findIds("dialogue");
      h.reset();
      await play(h, dialogueLine);
      expect(presenceOf(h, dialogue!)).toBe("initial");
      expect(motions(h)).toContainEqual({ element: dialogue, presence: "show" });
      await settle(h);
      h.reset();
      await play(h, actionLine);
      expect(motions(h)).toContainEqual({ element: dialogue, presence: "hide", lifts: true });
      expect(displayOf(h, dialogue!)).toBeUndefined();
      await settle(h);
      expect(displayOf(h, dialogue!)).toBe("none");
    });
  });

  test("opens and closes at once when displayed instantly", async () => {
    const h = harness(MENU);
    await h.ready;
    const ui = h.game.module.ui;
    ui.setMotion(true);
    h.reset();
    await ui.openLayout("menu", undefined, true);
    const root = (ui as any)._mountedLayouts.get("menu").element.id;
    await ui.closeLayout("menu", undefined, true);
    await flushMicrotasks(10);
    expect(motions(h)).toEqual([]);
    expect(destroyed(h, root)).toHaveLength(1);
  });
});
