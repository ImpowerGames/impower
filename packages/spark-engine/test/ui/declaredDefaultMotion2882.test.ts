import { describe, expect, it } from "vitest";
import { type File } from "@impower/sparkdown/src/compiler/types";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { partsOf } from "../harness/markedParts";

const DEFAULTS = `override animation {
  declare show = { timing = { delay = 0.5 } }
  declare hide = { timing = { delay = 1.25 } }
}
`;

const MIXED = `define animation.slow_in {
  keyframes { { opacity = "0" }, { opacity = "1" } }
  timing { duration = "4s" }
}
define animation.late_out {
  keyframes { { opacity = "1" }, { opacity = "0" } }
  timing { duration = "1s", delay = "5s" }
}
define transition.mixed {
  on_show = animation.slow_in
  on_hide = animation.late_out
}
`;

const ART: File ={ uri: "inmemory:///bg.png", type: "image", name: "bg", ext: "png", src: "/file:/proj/bg.png?v=1" };

const held = (beat: any): number =>
  (Object.values(beat.text ?? {}).flat()[0] as { after?: number } | undefined)?.after ?? 0;

const wire = (messages: any[]): any[] =>
  messages.flatMap((m) =>
    m.method === "ui/batch" && Array.isArray(m.params?.messages) ? wire(m.params.messages) : [m],
  );

const lastImageWrite = (h: ReturnType<typeof createHarness>, target: string) =>
  wire(h.messages)
    .filter((m) => m.method === "ui/write-image" && m.params?.target === target)
    .at(-1)?.params;

describe("the line's own show and hide play their declared timing, and `wait` counts it (I-2882)", () => {
  it("`[[open inventory wait]]` plays the declared `show` delay and holds for it", async () => {
    const h = createHarness(
      `${DEFAULTS}
replace layout main {
  talkbox {
    content #kind=dialogue #clear {
      text
    }
  }
}
layout inventory {
  text "Bag"
}
scene start
  Hi.
end
`,
      0,
      { reactive: true, autoOpenAll: false },
    );
    await h.ready;
    h.jumpToFlow("start");
    expect(h.errors).toEqual([]);
    const beat = h.game.module.interpreter.parse(partsOf("[[open inventory wait]] Hello"), "main", {} as any);
    h.reset();
    await h.game.module.ui.applyLayoutInstructions(beat.layout!, false);
    await flushMicrotasks();
    const animations = wire(h.messages)
      .filter((m) => m.method === "ui/animate")
      .flatMap((m) => m.params?.effects ?? [])
      .flatMap((e: any) => e.animations ?? []);
    expect(animations).toEqual(
      expect.arrayContaining([expect.objectContaining({ $name: "show", timing: expect.objectContaining({ delay: "0.5s" }) })]),
    );
    expect(held(beat)).toBe(0.5);
  });

  it("`[[hide backdrop wait]]` on a picture with `@hide` styles plays the declared `hide` delay", async () => {
    const h = createHarness(
      `${DEFAULTS}
override style.stage {
  (>> styled_exit) {
    opacity = 1
    (@initial) { opacity = 0 }
    (@show) { transition_duration = "280ms" }
    (@hide) { opacity = 0 }
  }
}
replace layout stage {
  backdrop styled_exit { image }
}
replace layout main {
  talkbox { content #kind=dialogue #clear { text } }
}
scene start
  Hi.
end
`,
      0,
      { assets: [ART], reactive: true },
    );
    await h.ready;
    h.jumpToFlow("start");
    expect(h.errors).toEqual([]);
    const ui = h.game.module.ui;
    await ui.image.write("backdrop", [{ control: "show", assets: ["bg"] }], true);
    ui.setMotion(true);
    const beat = h.game.module.interpreter.parse(partsOf("[[hide backdrop wait]] Hello"), "main", {} as any);
    h.reset();
    await ui.image.write("backdrop", beat.image!["backdrop"]!, false);
    await flushMicrotasks(50);
    const animations = wire(h.messages)
      .filter((m) => m.method === "ui/write-image" && m.params?.target === "backdrop")
      .flatMap((m) => m.params?.instructions ?? [])
      .flatMap((e: any) => e.targetAnimations ?? []);
    expect(animations).toEqual(
      expect.arrayContaining([expect.objectContaining({ $name: "hide", timing: expect.objectContaining({ delay: "1.25s" }) })]),
    );
    expect(held(beat)).toBe(1.25);
  });

  it("`[[show backdrop bg wait]]` over a picture already shown holds for the replaced picture's declared `hide`", async () => {
    const h = createHarness(`${DEFAULTS}\nscene start\n  Hi.\nend\n`, 0, { assets: [ART] });
    await h.ready;
    h.jumpToFlow("start");
    expect(h.errors).toEqual([]);
    const ui = h.game.module.ui;
    await ui.image.write("backdrop", [{ control: "show", assets: ["bg"] }], true);
    const beat = h.game.module.interpreter.parse(partsOf("[[show backdrop bg wait]] Hello"), "main", {} as any);
    h.reset();
    await ui.image.write("backdrop", beat.image!["backdrop"]!, false);
    await flushMicrotasks();
    const content = lastImageWrite(h, "backdrop")?.instructions.at(-1)?.content;
    expect(content?.previousHideAnimations).toEqual(
      expect.arrayContaining([expect.objectContaining({ $name: "hide", timing: expect.objectContaining({ delay: "1.25s" }) })]),
    );
    expect(held(beat)).toBe(1.25);
  });

  it("`wait` on a layout's `using` transition counts the transition stretched to the written `over`, with its declared delay", async () => {
    const h = createHarness(
      `${MIXED}
replace layout main { talkbox { content #kind=dialogue #clear { text } } }
layout inventory { text "Bag" }
scene start
  Hi.
end
`,
      0,
      { reactive: true, autoOpenAll: false },
    );
    await h.ready;
    h.jumpToFlow("start");
    expect(h.errors).toEqual([]);
    const ui = h.game.module.ui;
    await ui.applyLayoutInstructions([{ control: "open", name: "inventory" }], true);
    const beat = h.game.module.interpreter.parse(partsOf("[[close inventory using mixed over 2s wait]] Hello"), "main", {} as any);
    h.reset();
    await ui.applyLayoutInstructions(beat.layout!, false);
    await flushMicrotasks();
    const animations = wire(h.messages)
      .filter((m) => m.method === "ui/animate")
      .flatMap((m) => m.params?.effects ?? [])
      .flatMap((e: any) => e.animations ?? []);
    expect(animations).toEqual(
      expect.arrayContaining([expect.objectContaining({ $name: "late_out", timing: expect.objectContaining({ delay: "5s", duration: "0.5s" }) })]),
    );
    expect(held(beat)).toBe(5.5);
    expect(held(h.game.module.interpreter.parse(partsOf("[[open inventory using mixed over 2s wait]] Hello"), "main", {} as any))).toBe(5.5);
  });

  it("`wait` on a picture's transition stretched by `over` counts each animation at the length it plays, with its own declared delay", async () => {
    const h = createHarness(
      `${MIXED}
scene start
  Hi.
end
`,
      0,
      { assets: [ART] },
    );
    await h.ready;
    h.jumpToFlow("start");
    expect(h.errors).toEqual([]);
    const ui = h.game.module.ui;
    await ui.image.write("backdrop", [{ control: "show", assets: ["bg"] }], true);
    const beat = h.game.module.interpreter.parse(partsOf("[[show backdrop bg using mixed over 2s wait]] Hello"), "main", {} as any);
    h.reset();
    await ui.image.write("backdrop", beat.image!["backdrop"]!, false);
    await flushMicrotasks();
    const content = lastImageWrite(h, "backdrop")?.instructions.at(-1)?.content;
    expect(content?.enterAnimations).toEqual(
      expect.arrayContaining([expect.objectContaining({ timing: expect.objectContaining({ delay: "0s", duration: "2s" }) })]),
    );
    expect(content?.previousHideAnimations).toEqual(
      expect.arrayContaining([expect.objectContaining({ timing: expect.objectContaining({ delay: "5s", duration: "0.5s" }) })]),
    );
    expect(held(beat)).toBe(5.5);
  });
});
