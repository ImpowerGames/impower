import { expect } from "vitest";
import { Coordinator } from "../../../src/game/core/classes/Coordinator";
import type { Game } from "../../../src/game/core/classes/Game";
import { createHarness, flushMicrotasks, type UIHarness } from "./uiTestHarness";
import { defineHeader } from "@impower/sparkdown/test/amendedHeaders";

export const PICTURES = ["mia@happy", "sam@calm", "tree"].map((name) => ({
  uri: `file:///${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `https://example.com/${name}.png`,
}));

export const fades = (...names: string[]): string =>
  names
    .map(
      (name) => `${defineHeader(`style.${name}`)} {
  opacity = 1
  transition = "opacity 0.3s"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}
`,
    )
    .join("\n");

export const fadesIn = (header: string, ...names: string[]): string => `${header} {
${names
  .map(
    (name) => `  (>> ${name}) {
    opacity = 1
    transition = "opacity 0.3s"
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
`,
  )
  .join("")}}
`;

export const NO_BOX = `override config.ui {
  layouts_initial = { }
}
`;

const CHARACTERS = `define character.mia {
  name = "MIA"
}

define character.sam {
  name = "SAM"
}
`;

export const castSource = (swap = "#swap=wait"): string => `${CHARACTERS}
${fadesIn("override style.stage", "actor")}

replace layout stage {
  cast ${swap} {
    template.actor {
      portrait #clear { image }
      said #clear { text }
    }
  }
}
replace layout main {
  scenery #clear { image }
  caption #clear { text }
}
`;

export const pairSource = (swap = "#swap=wait"): string => `${NO_BOX}
${fadesIn("override style.main", "thought", "aside")}

replace layout main {
  spot ${swap} {
    thought #clear { text }
    aside #clear { text }
  }
  scenery #clear { image }
  caption #clear { text }
}
`;

export const branchSource = (swap = "#swap=wait"): string => `${NO_BOX}
store shown = false
store mode = nil

${fadesIn("override style.main", "emblem", "plate")}

replace layout main {
  spot ${swap} {
    if shown then
      emblem { said #clear { text } }
    else
      plate { text "?" }
    end
  }
  scenery #clear { image }
  caption #clear { text }
}
`;

export const slotSource = (swap = "#swap=wait"): string => `override config.ui {
  layouts_initial = { "main", "menu", "home" }
}

${fades("home", "settings")}

replace layout main {
  scenery #clear { image }
  caption #clear { text }
}

layout menu {
  frame ${swap} {
    slot { home | settings }
  }
}

layout home {
  text "Home"
}

layout settings {
  said #clear { text }
}
`;

const SCENE = `
scene start
  Begin.
end
`;

export const letters = (text: string) => [...text].map((letter, i) => ({ text: letter, after: i * 0.05 }));

export const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" && Array.isArray(m.params?.messages) ? wire(m.params.messages) : [m],
  );

export const looks = (messages: any[]) =>
  wire(messages)
    .filter((m: any) => m?.method === "ui/presence")
    .flatMap((m: any) => m.params.effects as { element: string; presence: string }[])
    .map(({ element, presence }) => [element, presence]);

export const lineBatches = (h: UIHarness) =>
  h.messages.filter((m: any) => m?.method === "ui/batch" && m.params?.beat !== undefined);

export const destroyed = (messages: any[]) =>
  wire(messages)
    .filter((m: any) => m?.method === "ui/destroy")
    .map((m: any) => m.params.element as string);

export const written = (messages: any[], target: string) =>
  wire(messages).filter(
    (m: any) => m?.method === "ui/write-text" &&
      (m.params.target === target || m.params.elements?.some((id: string) => id.includes(`-${target}-`))) &&
      m.params.instructions.length > 0,
  );

export const marked = (messages: any[]) =>
  wire(messages)
    .filter((m: any) => m?.method === "ui/update" && m.params.attributes && "data-swap-state" in m.params.attributes)
    .map((m: any) => [m.params.element as string, m.params.attributes["data-swap-state"] as string | null]);

export const ids = (h: UIHarness, name: string) =>
  (h.game.module.ui as any).findElements(name).map((el: any) => el.id as string) as string[];

export const openStage = async (source: string, options: { holdLayout?: boolean; holdAnimations?: boolean } = {}) => {
  const h = createHarness(source + SCENE, 0, {
    reactive: true,
    autoOpenAll: false,
    assets: PICTURES as never,
    holdPresence: true,
    holdWords: true,
    ...options,
    beforeConnect: (game: Game) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  return h;
};

export const tick = async (coordinator: Coordinator<Game>, times = 10) => {
  for (let i = 0; i < times; i += 1) {
    await flushMicrotasks(10);
    (coordinator as any)._onTick?.(100);
  }
  await flushMicrotasks(20);
};

export const play = async (h: UIHarness, line: Record<string, unknown>) => {
  const coordinator = new Coordinator(h.game, { end: 0, ...line } as never);
  await tick(coordinator);
  return coordinator;
};

export const settle = async (h: UIHarness) => {
  while (h.releasePresence() + h.releaseWords() + h.releaseAnimations() + h.releaseLayout() > 0) {
    await flushMicrotasks(60);
  }
};

export const finish = async (h: UIHarness, presence: "show" | "hide", element?: string) => {
  for (const request of h.heldPresence()) {
    const { effects } = request.params;
    if (effects.every((effect: any) => effect.presence === presence && (element === undefined || effect.element === element))) {
      h.game.connection.receive({
        jsonrpc: "2.0",
        id: request.id,
        method: request.method,
        result: effects.map((effect: any) => effect.element),
      } as never);
    }
  }
  await flushMicrotasks(80);
};

export const click = async (coordinator: Coordinator<Game>) => {
  coordinator.onMessage({
    jsonrpc: "2.0",
    method: "event",
    params: { type: "pointerdown", button: 0 },
  } as never);
  coordinator.onUpdate({ deltaMS: 100 } as never);
  await tick(coordinator, 1);
};

export const moves = (messages: any[]) => wire(messages).filter((m: any) => m?.method === "ui/layout" && !m.params.settle);

export const emptied = (messages: any[]) =>
  wire(messages)
    .filter((m: any) => m?.method === "ui/update" && m.params.style?.display === "none")
    .map((m: any) => m.params.element as string);

export const atRest = (h: UIHarness): string[] => {
  const { swaps, timeline, motions } = (h.game.module.ui as any).parts;
  return [
    ...(swaps._groups.size > 0 ? ["a group is open"] : []),
    ...(swaps._waiting.size > 0 ? ["an element waits"] : []),
    ...(swaps._onIdle.length > 0 ? ["a line waits for a group"] : []),
    ...(timeline._retiring.size > 0 ? ["something old is left"] : []),
    ...(motions._beat ? ["a line's motions are open"] : []),
  ];
};
