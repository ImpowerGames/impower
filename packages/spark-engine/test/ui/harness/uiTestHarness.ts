import { nextBeat } from "../../harness/nextBeat";
import type { SystemConfiguration } from "../../../src/game/core/types/SystemConfiguration";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { type File } from "@impower/sparkdown/src/compiler/types";
import type { ProgramAddress } from "@impower/sparkdown/src/compiler/types";
import { vmBackendUnderTest } from "@impower/sparkdown/test/vmUnderTest";
import { writeBeatText } from "../../../src/game/core/classes/presenters/VisualNovelPresenter";
import type { Together } from "../../../src/game/core/classes/Connection";
import type { Game } from "../../../src/game/core/classes/Game";
import type { Instructions } from "../../../src/game/core/types/Instructions";
import { BEAT_LEAD_MS } from "../../../src/game/core/utils/sharedClock";
import {
  assetItemKey,
  type AssetItem,
} from "../../../src/game/modules/assets/types/AssetItem";
import { cloneMessage } from "../../harness/cloneMessage";
import { gameUnderTest } from "../../harness/gameUnderTest";
import { openEveryLayout } from "../../harness/openEveryLayout";
import { seconds } from "./wireMessages";

export const MAIN_URI = "inmemory:///main.sd";

export interface StartedText {
  target: string;
  text: string;
  at: number;
  elements?: string[];
}

export interface UIHarness {
  game: Game;
  readonly errors: string[];
  readonly messages: any[];
  ready: Promise<void>;
  reset(): void;
  preview(line?: number): Promise<ProgramAddress | null>;
  reconnect(): Promise<void>;
  jumpTo(address: ProgramAddress): void;
  jumpToFlow(flow: string): void;
  nextBeat(): Instructions | undefined;
  display(instructions: Instructions, instant: boolean): Promise<void>;
  emitEvent(type: string, elementId: string, extra?: Record<string, unknown>): void;
  observedElementIds(): string[];
  snapshot(): unknown[];
  snapshotFiltered(prefix: string): unknown[];
  snapshotWire(prefix: string): unknown[];
  timerDelays(): number[];
  flushTimers(): void;
  releaseAssets(pin?: string): number;
  heldAssetLoadCount(): number;
  heldWords(): any[];
  releaseWords(waits?: { line?: number; resize?: number; motion?: number }): number;
  startedTexts(target?: string): StartedText[];
  heldPresence(): any[];
  releasePresence(): number;
  heldLayout(): any[];
  releaseLayout(moved?: string[]): number;
  releaseAnimations(): number;
  heldExits(): any[];
  releaseExits(count?: number): number;
  releaseMotionEnded(): number;
  releaseWordsPainted(error?: { code: number; message: string }): number;
  holdAudioLoads(hold: boolean): void;
  heldAudioLoads(): any[];
  releaseAudioLoads(loads?: any[]): number;
}

export function compileUI(
  source: string,
  opts?: {
    seedBuiltinsIntoStory?: boolean;
    assets?: File[];
    scripts?: Record<string, string>;
  },
) {
  const compiler = new SparkdownCompiler(vmBackendUnderTest);
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: opts?.seedBuiltinsIntoStory ?? true,
    files: [
      {
        uri: MAIN_URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
      ...Object.entries(opts?.scripts ?? {}).map(([uri, text]) => ({
        uri,
        type: "script",
        name: uri.split("/").pop()!.replace(/\.sd$/, ""),
        ext: "sd",
        text,
        version: 1,
        languageId: "sparkdown",
      })),
      ...(opts?.assets ?? []),
    ],
  });
  const result = compiler.compile({ textDocument: { uri: MAIN_URI } });
  const errors: string[] = [];
  for (const docDiags of Object.values(result.program.diagnostics ?? {})) {
    for (const d of docDiags as any[]) {
      if (d?.severity === 1 || d?.severity == null) {
        const msg =
          typeof d?.message === "string"
            ? d.message
            : (d?.message?.value ?? JSON.stringify(d));
        errors.push(msg);
      }
    }
  }
  if (!result.program.chunks) {
    throw new Error(
      "UI fixture failed to compile:\n  " + (errors.join("\n  ") || "(none)"),
    );
  }
  return { program: result.program, errors, compiler };
}

function resultForMethod(method: string, params?: any): unknown {
  switch (method) {
    case "ui/animate":
      return [];
    case "ui/layout":
      return [];
    case "audio/load":
      return params;
    case "audio/batch":
      return [];
    case "assets/load": {
      const keys = ((params?.items ?? []) as AssetItem[]).map(assetItemKey);
      return { loaded: keys, failed: [], pinned: keys };
    }
    default:
      return "";
  }
}

export function createHarness(
  source: string,
  startLine = 0,
  opts?: {
    reactive?: boolean;
    autoOpenAll?: boolean;
    loadCheckpoint?: string;
    beforeConnect?: (game: Game) => void;
    connect?: boolean;
    holdForFirstBeat?: boolean;
    holdAssets?: boolean;
    holdPresence?: boolean;
    holdWords?: boolean;
    holdLayout?: boolean;
    holdAnimations?: boolean;
    holdExits?: boolean;
    holdMotionEnded?: boolean;
    holdWordsPainted?: boolean;
    assets?: File[];
    scripts?: Record<string, string>;
    progress?: SystemConfiguration["progress"];
    together?: Together;
  },
): UIHarness {
  const { program, errors } = compileUI(source, {
    assets: opts?.assets,
    scripts: opts?.scripts,
  });
  const messages: any[] = [];

  const pendingTimers: Array<{ fn: Function; args: any[]; ms: number }> = [];

  const game = gameUnderTest({
    program: program as any,
    previewFrom: { file: MAIN_URI, line: startLine },
    progress: opts?.progress,
    now: () => 0,
    setTimeout: ((fn: Function, ms?: number, ...args: any[]) => {
      if (ms != null && ms > 0) {
        pendingTimers.push({ fn, args, ms });
        return pendingTimers.length;
      }
      fn(...args);
      return 0;
    }) as any,
  } as any);

  if (opts?.autoOpenAll ?? true) {
    openEveryLayout(game);
  }

  opts?.beforeConnect?.(game);

  if (opts?.loadCheckpoint) {
    game.load(opts.loadCheckpoint);
  }

  const heldAssetLoads: any[] = [];
  const heldPresence: any[] = [];
  const heldWords: { request: any; line: number }[] = [];
  const started: StartedText[] = [];
  const motionEnds = new Map<string, number>();
  const heldLayout: any[] = [];
  const heldAnimations: any[] = [];
  const heldExits: any[] = [];
  const heldMotionEnded: any[] = [];
  const heldWordsPainted: any[] = [];
  let holdingAudioLoads = false;
  const heldAudioLoads: any[] = [];
  const holdsLayout = (msg: any) =>
    opts?.holdLayout === true &&
    msg?.method === "ui/layout" &&
    !msg.params?.settle;

  const reply = (msg: any) => {
    const result = resultForMethod(msg.method, msg.params);
    queueMicrotask(() => {
      game.connection.receive(
        cloneMessage({
          jsonrpc: "2.0",
          id: msg.id,
          method: msg.method,
          result,
        }),
      );
    });
  };

  const textAt = (write: any, wait = 0): StartedText => {
    const { target, instructions, time, elements, shown = 0 } = write.params;
    return {
      target,
      text: instructions.slice(shown).map((event: any) => event.text ?? "").join(""),
      at: Math.round(time + wait + (instructions[shown]?.after ?? 0) * 1000),
      ...(elements ? { elements } : {}),
    };
  };

  const answerWords = ({ request, line }: { request: any; line: number }, waits: { line?: number; resize?: number; motion?: number } = {}) => {
    const { texts } = request.params;
    const from = request.params.line ?? line + (waits.line ?? 0);
    const fires = Math.max(from, line);
    const starts: Record<string, number> = {};
    for (const { elements, waits: wait, until } of texts) {
      const moves = elements.length > 0 ? [] : until.map((id: string) => motionEnds.get(id) ?? 0);
      starts[wait] = Math.max(starts[wait] ?? 0, fires + (waits[wait as "resize" | "motion"] ?? 0), ...moves);
    }
    for (const text of texts.filter((each: any) => !each.told && each.elements.length > 0)) {
      const write = messages
        .flatMap((message) => (message?.method === "ui/batch" ? message.params.messages : []))
        .findLast((inner: any) => inner?.method === "ui/write-text" && inner.params.held && (inner.params.elements ?? text.elements).some((id: string) => text.elements.includes(id)));
      if (write) {
        const hold = text.hold ?? 0;
        const start = Math.max(starts[text.waits]!, from + hold);
        started.push({ ...textAt({ params: { ...write.params, elements: undefined, time: start - hold } }), elements: text.elements });
      }
    }
    queueMicrotask(() => {
      game.connection.receive(cloneMessage({ jsonrpc: "2.0", id: request.id, method: request.method, result: { line: from, ...starts } }));
    });
  };

  const noteTexts = (sent: any[]) => {
    for (const inner of sent) {
      if (inner?.method === "ui/write-text" && !inner.params.held && !inner.params.instant && inner.params.time != null && inner.params.instructions.length > 0) {
        started.push(textAt(inner));
      }
    }
  };

  const noteMotions = (sent: any[], from: number) => {
    for (const { element, animations } of sent.flatMap((inner) => (inner?.method === "ui/animate" ? inner.params.effects : []))) {
      const lengths = animations.flatMap(({ timing = {} }: any) =>
        timing.iterations === "infinite" ? [] : [(seconds(timing.delay) + seconds(timing.duration) * Number(timing.iterations ?? 1)) * 1000],
      );
      motionEnds.set(element, Math.max(motionEnds.get(element) ?? 0, from + Math.max(0, ...lengths)));
    }
  };

  const respond = (sent: any) => {
    const msg = cloneMessage(sent);
    messages.push(msg);
    noteMotions(msg?.method === "ui/batch" ? (msg.params?.messages ?? []) : [msg], msg?.params?.time ?? game.context.system.now());
    noteTexts(msg?.method === "ui/batch" ? (msg.params?.messages ?? []) : [msg]);
    if (msg?.method === "ui/batch" && Array.isArray(msg.params?.messages)) {
      for (const inner of msg.params.messages) {
        if (msg.params.beat === undefined && inner?.method !== "ui/presence") {
          continue;
        }
        if (inner?.method === "ui/presence" && "id" in inner) {
          if (opts?.holdPresence) {
            heldPresence.push(inner);
          } else {
            reply(inner);
          }
        }
        if (inner?.method === "ui/start-words") {
          const asked = { request: inner, line: msg.params.time ?? game.context.system.now() + BEAT_LEAD_MS };
          if (opts?.holdWords) {
            heldWords.push(asked);
          } else {
            answerWords(asked);
          }
        }
        if (inner?.method === "ui/layout" && "id" in inner) {
          if (holdsLayout(inner)) {
            heldLayout.push(inner);
          } else {
            reply(inner);
          }
        }
        if (inner?.method === "ui/animate" && "id" in inner) {
          if (opts?.holdAnimations) {
            heldAnimations.push(inner);
          } else {
            reply(inner);
          }
        }
        if (inner?.method === "ui/write-image" && "id" in inner && inner.params?.reportsExit) {
          if (opts?.holdExits) {
            heldExits.push(inner);
          } else {
            reply(inner);
          }
        }
      }
    }
    if (msg && typeof msg === "object" && "id" in msg && "params" in msg) {
      if (holdingAudioLoads && msg.method === "audio/load") {
        heldAudioLoads.push(msg);
        return;
      }
      if (opts?.holdAssets && msg.method === "assets/load") {
        heldAssetLoads.push(msg);
        return;
      }
      if (opts?.holdPresence && msg.method === "ui/presence") {
        heldPresence.push(msg);
        return;
      }
      if (holdsLayout(msg)) {
        heldLayout.push(msg);
        return;
      }
      if (opts?.holdAnimations && msg.method === "ui/animate") {
        heldAnimations.push(msg);
        return;
      }
      if (opts?.holdMotionEnded && msg.method === "ui/motion-ended") {
        heldMotionEnded.push(msg);
        return;
      }
      if (opts?.holdWordsPainted && msg.method === "ui/words-painted") {
        heldWordsPainted.push(msg);
        return;
      }
      if (opts?.holdExits && msg.method === "ui/write-image" && msg.params?.reportsExit) {
        heldExits.push(msg);
        return;
      }
      reply(msg);
    }
  };

  let connected: Promise<void> | null = null;
  const ensureConnected = () => {
    if (!connected) {
      connected = game.connect(respond, { holdForFirstBeat: opts?.holdForFirstBeat, together: opts?.together });
    }
    return connected;
  };

  const ready =
    opts?.connect === false
      ? Promise.resolve()
      : ensureConnected().then(() => flushMicrotasks(10));

  const harness: UIHarness = {
    game,
    errors,
    messages,
    ready,
    reset() {
      messages.length = 0;
      started.length = 0;
    },
    heldWords() {
      return heldWords.map(({ request }) => request);
    },
    releaseWords(waits) {
      const held = heldWords.splice(0, heldWords.length);
      for (const asked of held) {
        answerWords(asked, waits);
      }
      return held.length;
    },
    startedTexts(target) {
      return started.filter((text) => target === undefined || text.target === target);
    },
    preview(line = startLine) {
      return game.preview(MAIN_URI, line);
    },
    reconnect() {
      return game.connect(respond, { holdForFirstBeat: opts?.holdForFirstBeat, together: opts?.together });
    },
    jumpTo(address: ProgramAddress) {
      game.jumpTo(address);
    },
    jumpToFlow(flow: string) {
      game.jumpToFlow(flow);
    },
    nextBeat() {
      return nextBeat(game);
    },
    async display(instructions: Instructions, instant: boolean) {
      if (!instructions) {
        throw new Error("display() called with no instructions (empty beat?)");
      }
      const ui = game.module.ui;
      const audio = game.module.audio;
      ui.setMotion(!instant);
      const time = instant
        ? undefined
        : game.context.system.now() + BEAT_LEAD_MS;
      const audioTriggerIds: number[] = [];
      if (!instant && instructions.audio) {
        for (const [target, events] of Object.entries(instructions.audio)) {
          audioTriggerIds.push(audio.schedule(target, events as any));
        }
      }
      if (instructions.choices) {
        const choiceTargets = instructions.choices;
        choiceTargets.forEach((target, index) => {
          const handleClick = (): void => {
            ui.text.change("choose", choiceTargets);
            ui.image.clearAll(choiceTargets);
            ui.unobserve("click", target);
            ui.hideAll(choiceTargets);
            game.chosePathToContinue(index);
          };
          ui.observe("click", target, handleClick);
        });
      }
      await Promise.all(writeBeatText(ui, instructions, instant, time));
      if (instructions.image) {
        await Promise.all(
          Object.entries(instructions.image).map(([target, events]) =>
            ui.image.write(target, events as any, instant, time, instructions.speaker?.character),
          ),
        );
      }
      if (instructions.layout) {
        await ui.applyLayoutInstructions(instructions.layout, instant);
      }
      ui.refreshLayouts();
      if (audioTriggerIds.length > 0) {
        await flushMicrotasks(10);
        audio.triggerAll(audioTriggerIds, time);
      }
    },
    emitEvent(type: string, elementId: string, extra?: Record<string, unknown>) {
      game.connection.receive(
        cloneMessage({
          jsonrpc: "2.0",
          method: "event",
          params: { type, currentTargetId: elementId, ...extra },
        } as any),
      );
    },
    observedElementIds() {
      return flattenMessages(messages)
        .filter((m) => m.method === "ui/observe")
        .map((m) => m.params.element as string);
    },
    snapshot() {
      return normalizeMessages(messages);
    },
    snapshotFiltered(prefix: string) {
      return normalizeMessages(
        flattenMessages(messages).filter((m) => m.method?.startsWith(prefix)),
      );
    },
    snapshotWire(prefix: string) {
      return normalizeMessages(
        messages.filter((m) => m.method?.startsWith(prefix)),
      );
    },
    timerDelays(): number[] {
      return pendingTimers.map((t) => t.ms);
    },
    flushTimers() {
      const due = pendingTimers.splice(0, pendingTimers.length);
      for (const { fn, args } of due) {
        fn(...args);
      }
    },
    releaseAssets(pin?: string) {
      const held = heldAssetLoads.filter(
        (msg) => pin === undefined || msg.params?.pin === pin,
      );
      for (const msg of held) {
        heldAssetLoads.splice(heldAssetLoads.indexOf(msg), 1);
      }
      for (const msg of held) {
        reply(msg);
      }
      return held.length;
    },
    heldAssetLoadCount() {
      return heldAssetLoads.length;
    },
    heldPresence() {
      return heldPresence.slice();
    },
    heldLayout() {
      return heldLayout.slice();
    },
    releaseAnimations() {
      const held = heldAnimations.splice(0, heldAnimations.length);
      for (const msg of held) {
        queueMicrotask(() => {
          game.connection.receive(
            cloneMessage({ jsonrpc: "2.0", id: msg.id, method: msg.method, result: [0] }),
          );
        });
      }
      return held.length;
    },
    releaseLayout(moved: string[] = []) {
      const held = heldLayout.splice(0, heldLayout.length);
      for (const msg of held) {
        queueMicrotask(() => {
          game.connection.receive(
            cloneMessage({ jsonrpc: "2.0", id: msg.id, method: msg.method, result: moved }),
          );
        });
      }
      return held.length;
    },
    releasePresence() {
      const held = heldPresence.splice(0, heldPresence.length);
      for (const msg of held) {
        reply(msg);
      }
      return held.length;
    },
    heldExits() {
      return heldExits.slice();
    },
    releaseExits(count = heldExits.length) {
      const held = heldExits.splice(0, count);
      for (const msg of held) {
        reply(msg);
      }
      return held.length;
    },
    releaseMotionEnded() {
      const held = heldMotionEnded.splice(0, heldMotionEnded.length);
      for (const msg of held) {
        reply(msg);
      }
      return held.length;
    },
    releaseWordsPainted(error) {
      const held = heldWordsPainted.splice(0);
      for (const msg of held) {
        if (error) {
          game.connection.receive({ jsonrpc: "2.0", id: msg.id, method: msg.method, error } as never);
        } else {
          reply(msg);
        }
      }
      return held.length;
    },
    holdAudioLoads(hold: boolean) {
      holdingAudioLoads = hold;
    },
    heldAudioLoads() {
      return [...heldAudioLoads];
    },
    releaseAudioLoads(loads?: any[]) {
      const released = heldAudioLoads.filter(
        (msg) => !loads || loads.includes(msg),
      );
      for (const msg of released) {
        heldAudioLoads.splice(heldAudioLoads.indexOf(msg), 1);
        reply(msg);
      }
      return released.length;
    },
  };

  return harness;
}

export async function flushMicrotasks(rounds = 5): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

export async function settle(h: { game: unknown }): Promise<void> {
  for (let tick = 0; tick < 4; tick += 1) {
    await flushMicrotasks(10);
    (h.game as any)._coordinator?.onUpdate({ deltaMS: 1000 });
  }
  await flushMicrotasks(10);
}

const REGEX_META_RE = /[.*+?^${}()|[\]\\]/g;
const escapeRegExp = (s: string): string => s.replace(REGEX_META_RE, "\\$&");

const ID_BEARING_KEYS = new Set(["element", "parent", "before"]);
function collectElementIds(messages: any[]): string[] {
  const ids = new Set<string>();
  const visit = (value: any, key?: string): void => {
    if (typeof value === "string") {
      if (key && ID_BEARING_KEYS.has(key) && value) {
        ids.add(value);
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const v of value) {
        visit(v, key);
      }
      return;
    }
    if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) {
        visit(v, k);
      }
    }
  };
  visit(messages);
  return [...ids].sort((a, b) => b.length - a.length);
}

export function normalizeMessages(messages: any[]): unknown[] {
  const elementIds = new Map<string, string>();
  const requestIds = new Map<string, string>();

  const mapElementId = (id: string): string => {
    let mapped = elementIds.get(id);
    if (!mapped) {
      mapped = `e-${elementIds.size + 1}`;
      elementIds.set(id, mapped);
    }
    return mapped;
  };
  const mapRequestId = (id: string): string => {
    let mapped = requestIds.get(id);
    if (!mapped) {
      mapped = `req-${requestIds.size + 1}`;
      requestIds.set(id, mapped);
    }
    return mapped;
  };

  const idTokens = collectElementIds(messages);
  const elementIdRe =
    idTokens.length > 0
      ? new RegExp(
          `(?<![\\w-])(?:${idTokens.map(escapeRegExp).join("|")})(?![\\w-])`,
          "g",
        )
      : null;

  const normalizeValue = (value: any): any => {
    if (typeof value === "string") {
      if (elementIdRe) {
        return value.replace(elementIdRe, (m) => mapElementId(m));
      }
      return value;
    }
    if (Array.isArray(value)) {
      return value.map(normalizeValue);
    }
    if (value && typeof value === "object") {
      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(value)) {
        out[k] = normalizeValue(v);
      }
      return out;
    }
    return value;
  };

  const normalizeOne = (m: any): any => {
    const out: any = { method: m.method };
    if ("id" in m && m.id != null) {
      out.id = typeof m.id === "string" ? mapRequestId(m.id) : m.id;
    }
    if ("params" in m) {
      out.kind = "id" in m ? "request" : "notification";
      if (
        m.method === "ui/batch" && m.params?.beat === undefined &&
        m.params &&
        Array.isArray(m.params.messages)
      ) {
        out.params = { messages: m.params.messages.map(normalizeOne) };
      } else {
        out.params = normalizeValue(m.params);
      }
    } else {
      out.kind = "notification";
    }
    if ("result" in m) {
      out.result = normalizeValue(m.result);
    }
    return out;
  };
  return messages.map(normalizeOne);
}

export function flattenMessages(messages: any[]): any[] {
  const out: any[] = [];
  for (const m of messages) {
    if (m && m.method === "ui/batch" && m.params?.beat === undefined && Array.isArray(m.params?.messages)) {
      out.push(...m.params.messages);
    } else {
      out.push(m);
    }
  }
  return out;
}
