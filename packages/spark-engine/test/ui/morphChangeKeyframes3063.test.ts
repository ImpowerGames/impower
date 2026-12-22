import { describe, expect, test } from "vitest";
import { parseMorphRecipe } from "@impower/sparkdown/src/morph/recipe";
import { createHarness, flattenMessages } from "./harness/uiTestHarness";

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
<g data-name="rim.dialogue default"><path data-name="edge" d="M10,10 C40,10 60,10 90,10 L90,60 L10,60Z" fill="#335"/></g>
<g data-name="rim.action"><path data-name="edge" d="M10,10 C40,20 60,20 90,10 L90,60 L10,60Z" fill="#335"/></g>
<g data-name="header.off default"><path data-name="wedge" d="M40,10 C45,10 55,10 60,10 L50,10Z" fill="#a33"/></g>
<g data-name="header.on"><path data-name="wedge" d="M40,10 C45,5 55,5 60,10 L50,0Z" fill="#a33"/></g>
</svg>`;

const ASSETS = [{ uri: "inmemory:///box.svg", type: "image", name: "box", ext: "svg", data: BOX }] as any[];

const morph = (name: string, keyframes: string, duration: number) => `define morph.${name} {
  method = "match"
${keyframes ? `  keyframes {\n${keyframes}  }\n` : ""}  timing {
    trigger = "change"
    duration = ${duration}
    easing = "linear"
  }
}
`;

const RIM_IN = morph("rim_in", '    (from) { rim { state = "dialogue" } }\n    (to) { rim { state = "action" } }\n', 0.04);
const RIM_OUT = morph("rim_out", '    (from) { rim { state = "action" } }\n    (to) { rim { state = "dialogue" } }\n', 0.08);
const WEDGE_UP = morph("wedge_up", '    (to) { header { state = "on" } }\n', 0.2);
const RIM_TO_ACTION = morph("rim_to_action", '    (to) { rim { state = "action" } }\n', 0.06);
const ANY = morph("any", "", 0.5);

const source = (morphs: string[], looks: string[]) => `${morphs.join("\n")}
scene start
${looks.map((look, index) => `  [[show portrait box:${look}]]\n  Line ${index + 1}.`).join("\n")}
end
`;

async function writes(text: string, count: number, warnings: string[] = []) {
  const harness = createHarness(text, 0, { assets: ASSETS });
  (harness.game as any)._context.system.log = (message: unknown, severity: string) => {
    if (severity === "warning") warnings.push(String(message));
  };
  await harness.ready;
  harness.jumpToFlow("start");
  const result: any[] = [];
  for (let index = 0; index < count; index++) {
    harness.reset();
    await harness.display(harness.nextBeat()!, false);
    const write = flattenMessages(harness.messages).find(
      (message: any) => message?.method === "ui/write-image" && message.params.target === "portrait" && message.params.instructions.length,
    );
    result.push(write?.params.instructions[0].content);
  }
  return result;
}

const played = (content: any) =>
  (content?.morph?.plays ?? []).map((play: any) => {
    const keyframes = parseMorphRecipe(play.ref.recipes[play.morph])?.keyframes.map((keyframe) => keyframe.states);
    return [play.morph, play.timing.duration, keyframes];
  });

describe("a change morph's keyframes name the change it plays on (#3063)", () => {
  test("on one write that changes `rim` and `header`, `rim_in` plays on `rim` and `wedge_up` on `header`, each with its own timing", async () => {
    const [, changed, back] = await writes(
      source([RIM_IN, RIM_OUT, WEDGE_UP], ["rim.dialogue:header.off", "rim.action:header.on", "rim.dialogue:header.on"]),
      3,
    );
    expect(played(changed)).toEqual([
      ["rim_in", 0.04, [{ rim: "dialogue" }, { rim: "action" }]],
      ["wedge_up", 0.2, [{ header: "off" }, { header: "on" }]],
    ]);
    expect(played(back)).toEqual([["rim_out", 0.08, [{ rim: "action" }, { rim: "dialogue" }]]]);
  });

  test("a morph that names both ends is chosen over one that names one end, and that over one with no keyframes", async () => {
    const looks = ["rim.dialogue:header.off", "rim.action:header.on"];
    const [, both] = await writes(source([RIM_IN, RIM_TO_ACTION, ANY], looks), 2);
    expect(played(both)).toEqual([
      ["any", 0.5, [{ header: "off" }, { header: "on" }]],
      ["rim_in", 0.04, [{ rim: "dialogue" }, { rim: "action" }]],
    ]);
    const [, one] = await writes(source([RIM_TO_ACTION, ANY], looks), 2);
    expect(played(one)).toEqual([
      ["any", 0.5, [{ header: "off" }, { header: "on" }]],
      ["rim_to_action", 0.06, [{ rim: "dialogue" }, { rim: "action" }]],
    ]);
    const [, none] = await writes(source([ANY], looks), 2);
    expect(played(none)).toEqual([["any", 0.5, [{ header: "off", rim: "dialogue" }, { header: "on", rim: "action" }]]]);
  });

  test("a change in the direction no keyframed morph names is played by the morph with no keyframes, or cuts when there is none", async () => {
    const looks = ["rim.action:header.off", "rim.dialogue:header.off"];
    const [, withAny] = await writes(source([RIM_IN, ANY], looks), 2);
    expect(played(withAny)).toEqual([["any", 0.5, [{ rim: "action" }, { rim: "dialogue" }]]]);
    const [, without] = await writes(source([RIM_IN], looks), 2);
    expect(without.morph).toBeUndefined();
    expect(decodeURIComponent(without.background)).toContain("rim.dialogue");
  });

  test("two equally specific morphs for one group play nothing there and log the conflict warning naming both", async () => {
    const warnings: string[] = [];
    const twin = RIM_TO_ACTION.replace("define morph.rim_to_action", "define morph.rim_snap");
    const [, changed] = await writes(source([RIM_TO_ACTION, twin], ["rim.dialogue:header.off", "rim.action:header.off"]), 2, warnings);
    expect(changed.morph).toBeUndefined();
    expect(warnings).toEqual([expect.stringContaining("`rim_snap`, `rim_to_action` share group `rim`")]);
  });

  test("a tie on one group cuts that group only, while a morph that alone names another changing group still plays", async () => {
    const warnings: string[] = [];
    const twin = RIM_TO_ACTION.replace("define morph.rim_to_action", "define morph.rim_snap");
    const [, changed] = await writes(source([RIM_TO_ACTION, twin, WEDGE_UP], ["rim.dialogue:header.off", "rim.action:header.on"]), 2, warnings);
    expect(played(changed)).toEqual([["wedge_up", 0.2, [{ header: "off" }, { header: "on" }]]]);
    expect(warnings).toEqual([expect.stringContaining("`rim_snap`, `rim_to_action` share group `rim`")]);
  });

  test("`when` is judged on the new look, so a less specific morph takes the group when a more specific one is excluded", async () => {
    const gated = RIM_IN.replace('  method = "match"\n', '  method = "match"\n  when = "header.on"\n');
    const rimPlays = async (oldHeader: string, newHeader: string) => {
      const [, changed] = await writes(source([gated, RIM_TO_ACTION], [`rim.dialogue:header.${oldHeader}`, `rim.action:header.${newHeader}`]), 2);
      return played(changed).filter(([, , keyframes]: any) => keyframes.some((states: any) => "rim" in states)).map(([morph]: any) => morph);
    };
    expect(await rimPlays("off", "on")).toEqual(["rim_in"]);
    expect(await rimPlays("on", "off")).toEqual(["rim_to_action"]);
    expect(await rimPlays("off", "off")).toEqual(["rim_to_action"]);
  });

  test("two different ties on one picture each log their own warning, though their morph and group names run together", async () => {
    const warnings: string[] = [];
    const harness = createHarness(source([RIM_IN], ["rim.dialogue:header.off"]), 0, { assets: ASSETS });
    (harness.game as any)._context.system.log = (message: unknown, severity: string) => {
      if (severity === "warning") warnings.push(String(message));
    };
    await harness.ready;
    const ui = harness.game.module.ui as any;
    ui.morphs.reportShare("box", { morphs: ["a", "b"], groups: ["header", "rim"] });
    ui.morphs.reportShare("box", { morphs: ["a", "b", "header"], groups: ["rim"] });
    ui.morphs.reportShare("box", { morphs: ["a", "b"], groups: ["header", "rim"] });
    expect(warnings).toEqual([
      expect.stringContaining("`a`, `b` share groups `header`, `rim`"),
      expect.stringContaining("`a`, `b`, `header` share group `rim`"),
    ]);
  });
});
