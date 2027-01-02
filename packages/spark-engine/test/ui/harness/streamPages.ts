import { expect } from "vitest";
import { collectNodes } from "../../../src/game/modules/ui/reactive/reactiveRegions";
import { coordinator, press, tick } from "./reactiveDrivers";
import { wire } from "./swapStage";
import { createHarness, flushMicrotasks, type UIHarness } from "./uiTestHarness";

export interface PhoneOptions {
  stream?: string;
  incoming?: string;
  outgoing?: string;
  bubble?: string;
  look?: string;
  beside?: string;
  parts?: string;
  extra?: string;
}

export const BUBBLE = `  transition_property = "opacity, translate, layout"
  transition_duration = "0.38s"
  (@initial) { opacity = 0, translate = "0 12px" }
  (@hide) { opacity = 0, transition_duration = "0.22s" }`;

export const phone = (
  { stream = "#replace=run", incoming = "", outgoing = "#add=after", bubble = BUBBLE, beside = "", parts = "", extra = "" }: PhoneOptions,
  lines: string,
): string => `override config.ui {
  layouts_initial = { }
}

define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

define image.MIA {
  src = "https://example.com/mia.png"
}

define image.SAM {
  src = "https://example.com/sam.png"
}

layout phone {
  cast {
    template.actor {
      portrait #clear { image }
    }
  }
  banner {
    content.echo #kind=dialogue { text }
  }
  handset {
    stream.thread #advance=auto #pause=0.2s ${stream} {
      template.bubble.incoming #kind=dialogue #variant=receive ${incoming} { text }
      template.bubble.outgoing #kind=dialogue #variant=send ${outgoing} { text }
    }
    ${beside}
    compose {
      content.draft #kind=dialogue #variant=send #clear {
        text
      }
    }
  }
}

define style.phone {
  (>> draft) {
    (@hide) { opacity = 0 }
  }
  (>> actor) {
    transition = "opacity 0.3s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
  (>> bubble) {
  ${bubble}
  }
${parts}
}

${extra}

scene start
  [[open phone]]
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

export const shown = (h: UIHarness): string =>
  (coordinator(h)?._instructions?.text?.["dialogue"] ?? []).map((event: any) => event.text).join("");

const textOf = (entry: any): string => (entry.text["dialogue"] ?? []).map((event: any) => event.text).join("");

export const entryTexts = (h: UIHarness, index = 0): string[] => h.game.module.ui.streams.entries("phone", index).map(textOf);

export const mountOf = (h: UIHarness, index = 0): any => (h.game.module.ui as any).streams._mounted.get(`phone/${index}`)?.[0];

export const entryIds = (h: UIHarness, text: string, index = 0): string[] => {
  const all = h.game.module.ui.streams.entries("phone", index);
  return mountOf(h, index).entries.flatMap((view: any, at: number) =>
    all[at] && textOf(all[at]) === text ? collectNodes(view.group).map((root: any) => root.id as string) : [],
  );
};

export const beatBatches = (h: UIHarness): any[] =>
  h.messages.filter((m: any) => m?.method === "ui/batch" && m.params?.beat !== undefined);

export const swapsSent = (h: UIHarness): any[] => beatBatches(h).filter((m) => m.params.swap === true);

export const effectsIn = (messages: any[]): any[] =>
  wire(messages)
    .filter((m: any) => m?.method === "ui/presence")
    .flatMap((m: any) => m.params.effects);

export const playing = (messages: any[], presence: "show" | "hide"): string[] =>
  effectsIn(messages)
    .filter((effect) => effect.presence === presence)
    .map((effect) => effect.element);

export const askedIn = (messages: any[]): string[] =>
  wire(messages)
    .filter((m: any) => m?.method === "ui/start-words")
    .flatMap((m: any) => m.params.texts.flatMap((text: any) => text.elements));

export const writesOf = (messages: any[], text: string): any[] =>
  wire(messages).filter(
    (m: any) => m?.method === "ui/write-text" && m.params.instructions.map((event: any) => event.text).join("") === text,
  );

export const openPhone = async (source: string, options: Parameters<typeof createHarness>[2] = {}): Promise<UIHarness> => {
  const h = createHarness(source, 0, {
    autoOpenAll: false,
    holdPresence: true,
    holdLayout: true,
    holdWords: true,
    beforeConnect(game) {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
    ...options,
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  return h;
};

export const release = async (h: UIHarness): Promise<number> => {
  const released = h.releasePresence() + h.releaseLayout() + h.releaseWords() + h.releaseAnimations();
  await flushMicrotasks(80);
  return released;
};

export const settleAll = async (h: UIHarness): Promise<void> => {
  while ((await release(h)) > 0) {
    await tick(h, 0, 20);
  }
};

export const playUntil = async (source: string, until: string): Promise<UIHarness> => {
  const h = await openPhone(source);
  h.game.start();
  for (let i = 0; i < 300 && !(shown(h) === until && coordinator(h)._finishedExecution); i += 1) {
    await release(h);
    await tick(h, 100, 20);
  }
  expect(shown(h)).toBe(until);
  await settleAll(h);
  h.reset();
  return h;
};

export const clickOn = async (h: UIHarness): Promise<void> => {
  await press(h, 20);
  await tick(h, 0, 60);
};

export const answer = async (h: UIHarness, presence: "show" | "hide", within = ""): Promise<number> => {
  let answered = 0;
  for (const request of h.heldPresence()) {
    const { effects } = request.params;
    if (effects.every((effect: any) => effect.presence === presence && effect.element.includes(within))) {
      answered += 1;
      h.game.connection.receive({
        jsonrpc: "2.0",
        id: request.id,
        method: request.method,
        result: effects.map((effect: any) => effect.element),
      } as never);
    }
  }
  await flushMicrotasks(100);
  return answered;
};
