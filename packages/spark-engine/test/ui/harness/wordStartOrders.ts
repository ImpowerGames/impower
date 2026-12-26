import { BEAT_LEAD_MS } from "../../../src/game/core/utils/sharedClock";
import { coordinator, press } from "./reactiveDrivers";
import { createHarness, flushMicrotasks, type UIHarness } from "./uiTestHarness";

export const ORDER_EVENTS = [
  "a line whose words waited",
  "a line whose words started with it",
  "a line that shows all at once",
  "a line that moves on by itself",
  "a click",
  "a click while the words waited",
  "a line left before its words started",
  "an answer after a click",
  "an answer for a line already left",
  "an answer given twice",
  "an answer later than the start it names",
  "a refused answer",
  "a motion that ends late",
  "an entry that arrives after a move",
] as const;

export type OrderEvent = (typeof ORDER_EVENTS)[number];

const LINES = 24;

const KINDS: ((n: number) => string)[] = [
  (n) => `SAM: W${n}w one more line.`,
  (n) => `MIA: W${n}w someone else.`,
  (n) => `W${n}w they walk on.`,
  (n) => `SAM: [[show portrait SAM]] W${n}w with a picture.`,
  (n) => `MIA: W${n}w and later [[show portrait MIA]] a picture.`,
  (n) => `<speed=0>W${n}w at once.`,
  (n) => `SAM: W${n}w goes on. >>`,
  (n) => `(write note N${n}n) SAM: W${n}w with a note.`,
  (n) => `SAM: W${n}w then (write note N${n}n) a note.`,
  (n) => `MIA: [[show portrait MIA over 0.4s wait]] W${n}w after a picture.`,
  (n) => `MIA [log]: W${n}w in the log too.`,
];

const SOURCE = (lines: readonly string[]) => `define config.ui {
  layouts_initial = { }
}

define image.SAM {
  src = "https://example.com/sam.png"
}

define image.MIA {
  src = "https://example.com/mia.png"
}

define style.box {
  transition = "layout 300ms"
}

define style.portrait {
  opacity = 1
  transition = "opacity 600ms"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}

define style.said {
  transition = "opacity 300ms, layout 300ms"
  (@initial) { opacity = 0 }
}

override typewriter.action {
  start_after = "motion"
}

layout main {
  portrait { image }
  box {
    speakername #clear { text }
    dialogue #clear { text }
    action #clear { text }
  }
  note { text }
  stream.log {
    template.dialogue.said #variant=log { text }
  }
}

scene start
${lines.map((line) => `  ${line}`).join("\n")}
end
`;

const randomOf = (seed: number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
};

interface Line {
  starts: number[];
  wholes: number;
  sounds: number[];
  asked: boolean;
  clickedAt?: number;
  clickedWaiting?: boolean;
  left?: boolean;
  lasts: number;
  finishedAt?: number;
}

interface Answer {
  request: any;
  at: number;
  line: number;
  fires: number;
  words: number;
  refused: boolean;
  held: ReadonlyMap<string, unknown>;
}

const textOf = (write: any): string => write.params.instructions.map((event: any) => event.text ?? "").join("");

const numberOf = (text: string): number | undefined => {
  const found = /W(\d+)w/.exec(text);
  return found ? Number(found[1]) : undefined;
};

export async function playOrder(seed: number, note: (event: OrderEvent) => void): Promise<string | undefined> {
  const random = randomOf(seed);
  const pick = <T,>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!;
  const script = Array.from({ length: LINES }, (_, n) => (n < LINES - 1 ? pick(KINDS)(n) : `SAM: W${n}w the end.`));
  const h: UIHarness = createHarness(SOURCE(script), 0, {
    reactive: true,
    autoOpenAll: false,
    holdWords: true,
    holdPresence: true,
    holdLayout: true,
    beforeConnect: (game) => {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
    },
  });
  await h.ready;
  const log: string[] = [...script];
  const problem = (told: string) => `${told}\n${log.join("\n")}`;
  if (h.errors.length > 0) {
    return problem(h.errors.join("\n"));
  }
  let now = 0;
  h.game.context.system.now = () => now;
  const lines = Array.from({ length: LINES }, (): Line => ({ starts: [], wholes: 0, sounds: [], asked: false, lasts: 0 }));
  const current = (): number | undefined => {
    const text = coordinator(h)?._instructions?.text ?? {};
    return numberOf(Object.values<any>(text).flat().map((event) => event.text ?? "").join(""));
  };
  const audio = h.game.module.audio as any;
  let sound = 0;
  audio.schedule = () => (sound += 1);
  audio.isReady = () => true;
  audio.triggerAll = (ids: number[], at: number) => {
    const line = current();
    if (line !== undefined && ids.some((id) => coordinator(h)._audioTriggerIds.includes(id))) {
      lines[line]!.sounds.push(at);
      log.push(`${now}: line ${line} sounds at ${at}`);
    }
  };

  const waiting = new Map<string, any>();
  const answers: Answer[] = [];
  let read = 0;

  const typed = (line: number, at: number) => {
    const { starts } = lines[line]!;
    log.push(`${now}: line ${line} types at ${at}`);
    if (!starts.some((start) => Math.abs(start - at) < 1)) {
      starts.push(at);
    }
  };

  const hear = () => {
    for (; read < h.messages.length; read += 1) {
      const batch = h.messages[read];
      const messages = batch?.method === "ui/batch" ? batch.params.messages : [batch];
      for (const message of messages) {
        if (message?.method === "ui/write-text") {
          for (const element of message.params.elements ?? [message.params.target]) {
            waiting.delete(element);
            if (message.params.held) {
              waiting.set(element, message);
            }
          }
          const line = numberOf(textOf(message));
          if (line === undefined || message.params.held) {
            continue;
          }
          if (message.params.instant) {
            lines[line]!.wholes += 1;
            log.push(`${now}: line ${line} is whole`);
          } else {
            const { instructions, shown = 0, time } = message.params;
            typed(line, time + (instructions[shown]?.after ?? 0) * 1000);
          }
        } else if (message?.method === "ui/start-words") {
          const fires = batch.params.time ?? now + BEAT_LEAD_MS;
          const line = message.params.line ?? fires;
          const report = now + pick([0, 5, 20, 60, 240]);
          const words = pick([0, 0, 120, 300, 700]);
          answers.push({ request: message, at: report, line, fires: Math.max(line, fires), words, refused: random() < 0.08, held: new Map(waiting) });
          lines[current()!]!.asked = true;
          log.push(`${now}: line ${current()} asks, answered at ${report} with ${words}`);
        }
      }
    }
  };

  const answer = async ({ request, line, fires, words, refused, held }: Answer) => {
    const { texts, line: from = line } = request.params;
    const told = { jsonrpc: "2.0", id: request.id, method: request.method };
    const standing = (element: string) => (waiting.get(element) === held.get(element) ? waiting.get(element) : undefined);
    const answered = texts.some(({ elements }: any) => elements.some(standing));
    if (refused) {
      note("a refused answer");
      log.push(`${now}: refused`);
      h.game.connection.receive({ ...told, error: { code: -32000, message: "refused" } } as never);
    } else {
      const starts = Object.fromEntries(texts.map(({ waits }: any) => [waits, fires + words]));
      for (const { elements, waits, hold = 0 } of texts) {
        for (const element of elements) {
          const write = standing(element);
          const own = write && numberOf(textOf(write));
          if (own !== undefined) {
            waiting.delete(element);
            typed(own, Math.max(starts[waits], from + hold));
          }
        }
      }
      if (fires + words < now) {
        note("an answer later than the start it names");
      }
      if (!answered) {
        note(waiting.size > 0 ? "an answer for a line already left" : "an answer after a click");
      }
      h.game.connection.receive({ ...told, result: { line: from, ...starts } } as never);
      if (random() < 0.1) {
        note("an answer given twice");
        h.game.connection.receive({ ...told, result: { line: from + 40, ...starts } } as never);
      }
    }
    await flushMicrotasks(20);
    hear();
  };

  const step = async (ms: number) => {
    const until = now + ms;
    for (let next = answers.findIndex(({ at }) => at <= until); next >= 0; next = answers.findIndex(({ at }) => at <= until)) {
      const [due] = answers.splice(next, 1);
      now = Math.max(now, due!.at);
      await answer(due!);
    }
    now = until;
    if (h.heldPresence().length > 0 && random() < 0.2) {
      note("a motion that ends late");
      h.releasePresence();
    }
    if (h.heldLayout().length > 0 && random() < 0.2) {
      h.releaseLayout();
    }
    const line = current();
    coordinator(h)?.onUpdate({ deltaMS: ms });
    await flushMicrotasks(20);
    hear();
    if (line !== undefined && lines[line]!.finishedAt === undefined && coordinator(h)?._finishedExecution && current() === line) {
      lines[line]!.finishedAt = now;
    }
  };

  h.game.start();
  await flushMicrotasks(20);
  hear();
  for (let turn = 0; turn < 4_000; turn += 1) {
    const line = current();
    const beat = coordinator(h);
    if (line !== undefined) {
      lines[line]!.lasts = (beat._instructions.end ?? 0) * 1000;
      if (beat._instructions.auto) {
        note("a line that moves on by itself");
      }
    }
    if (line === LINES - 1 && beat._finishedExecution && answers.length === 0) {
      break;
    }
    const chance = random();
    if (chance < 0.05 && line !== undefined) {
      const state = lines[line]!;
      note("a click");
      log.push(`${now}: click on line ${line}`);
      if (!beat._finishedExecution) {
        state.clickedAt ??= now;
        if (state.asked && state.starts.length === 0) {
          state.clickedWaiting = true;
          note("a click while the words waited");
        }
      }
      if (line < LINES - 1 || !beat._finishedExecution) {
        await press(h, 20);
        hear();
      }
    } else if (chance < 0.06 && line !== undefined && line < LINES - 1) {
      if (lines[line]!.starts.length === 0 && lines[line]!.wholes === 0) {
        note("a line left before its words started");
      }
      lines[line]!.left = true;
      log.push(`${now}: line ${line} is left`);
      h.game.clickedToContinue();
      await flushMicrotasks(20);
      hear();
    } else {
      await step(pick([4, 16, 16, 33, 90]));
    }
  }
  h.releasePresence();
  h.releaseLayout();
  for (let i = 0; i < 40; i += 1) {
    await step(50);
  }

  if (current() !== LINES - 1 || !coordinator(h)._finishedExecution) {
    return problem(`the story stands on line ${current()} at the end`);
  }
  const stays = [...waiting.values()].map(textOf).filter(Boolean);
  if (answers.length > 0 || stays.length > 0) {
    return problem(`text still waits at the end: ${stays}`);
  }
  for (const [n, line] of lines.entries()) {
    const { starts, wholes, sounds, clickedAt, left, lasts, finishedAt } = line;
    const once = script[n]!.includes("<speed=0>");
    const logged = script[n]!.includes("[log]");
    if (starts.length > (logged ? 2 : 1)) {
      return problem(`line ${n} started ${starts.length} times: ${starts}`);
    }
    if (left) {
      continue;
    }
    if (starts.length + wholes === 0) {
      return problem(`line ${n} never started`);
    }
    if (sounds.length > 1) {
      return problem(`line ${n} sounded ${sounds.length} times`);
    }
    const start = starts.length > 0 ? Math.max(...starts) : undefined;
    if (starts.length > 1) {
      note("an entry that arrives after a move");
    }
    if (start === undefined) {
      if (clickedAt === undefined && !once) {
        return problem(`line ${n} was whole without a click`);
      }
      continue;
    }
    note(once ? "a line that shows all at once" : line.asked ? "a line whose words waited" : "a line whose words started with it");
    if (clickedAt !== undefined) {
      continue;
    }
    if (sounds.length === 1 && Math.abs(sounds[0]! - start) > 1) {
      return problem(`line ${n} types at ${start} and sounds at ${sounds[0]}`);
    }
    if (finishedAt !== undefined && !once && (finishedAt - start < lasts - 95 || finishedAt - start > lasts + 95 + BEAT_LEAD_MS)) {
      return problem(`line ${n} types at ${start}, lasts ${lasts} and ends at ${finishedAt}`);
    }
  }
  return undefined;
}
