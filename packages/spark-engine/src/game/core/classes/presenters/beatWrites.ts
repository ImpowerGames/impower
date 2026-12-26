import { ownEntry } from "../../../core/utils/ownEntry";
import type { TextInstruction } from "../../types/Instruction";
import type { Instructions } from "../../types/Instructions";

interface BeatWriteUI {
  wordsTime(time: number, target: string): number;
  text: {
    change(
      reason: "text write",
      target: string,
      sequence: TextInstruction[],
      instant?: boolean,
      time?: number,
      shown?: number,
    ): Promise<void>;
    change(
      reason: "line replace" | "text erase",
      targets: readonly string[],
    ): Promise<void>;
  };
}

export type BeatWritePhase =
  | { kind: "erase"; after: number }
  | { kind: "write"; after: number; replace: boolean; events: TextInstruction[] };

export function splitBeatWritePhases(
  events: readonly TextInstruction[],
): BeatWritePhase[] {
  const phases: BeatWritePhase[] = [];
  for (const event of events) {
    if (event.control === "erase") {
      phases.push({ kind: "erase", after: event.after ?? 0 });
      continue;
    }
    const prev = phases.at(-1);
    if (!prev || prev.kind === "erase" || event.replace) {
      phases.push({
        kind: "write",
        after: event.after ?? 0,
        replace: Boolean(event.replace),
        events: [event],
      });
    } else {
      prev.events.push(event);
    }
  }
  return phases;
}

export function finalBeatWritePhase(
  events: readonly TextInstruction[],
): BeatWritePhase | undefined {
  return splitBeatWritePhases(events).at(-1);
}

export interface BeatWritePlan {
  immediateReplaceTargets: string[];
  immediateEraseTargets: string[];
  writeTargets: string[];
  dispatches: [target: string, events: TextInstruction[]][];
  finalWriteEvents: Map<string, TextInstruction[]>;
}

export function planBeatWrites(
  writes: Record<string, TextInstruction[]> | undefined,
  instant = false,
): BeatWritePlan {
  const immediateReplaceTargets: string[] = [];
  const immediateEraseTargets: string[] = [];
  const writeTargets: string[] = [];
  const dispatches: [string, TextInstruction[]][] = [];
  const finalWriteEvents = new Map<string, TextInstruction[]>();
  for (const [target, events] of Object.entries(writes ?? {})) {
    const phases = splitBeatWritePhases(events);
    if (phases.length === 0) continue;
    const first = phases[0]!;
    const last = phases.at(-1)!;
    if (last.kind === "write") {
      writeTargets.push(target);
      finalWriteEvents.set(target, last.events);
    }
    if (instant || (phases.length === 1 && first.after <= 0)) {
      if (last.kind === "erase") {
        immediateEraseTargets.push(target);
      } else {
        immediateReplaceTargets.push(target);
        dispatches.push([target, last.events]);
      }
      continue;
    }
    if (first.after <= 0 && first.kind === "write") {
      immediateReplaceTargets.push(target);
    }
    dispatches.push([target, events]);
  }
  return {
    immediateReplaceTargets,
    immediateEraseTargets,
    writeTargets,
    dispatches,
    finalWriteEvents,
  };
}

export function prepareBeatWrites(
  ui: BeatWriteUI,
  plan: BeatWritePlan,
): void {
  if (plan.immediateReplaceTargets.length > 0) {
    ui.text.change("line replace", plan.immediateReplaceTargets);
  }
  if (plan.immediateEraseTargets.length > 0) {
    ui.text.change("text erase", plan.immediateEraseTargets);
  }
}

const countedFromLine = (events: TextInstruction[], wordsAfter: number): TextInstruction[] =>
  wordsAfter > 0
    ? events.map((event) => ({ ...event, after: (event.after ?? 0) + wordsAfter, wordsAfter }))
    : events;

export function writeBeatWrites(
  ui: BeatWriteUI,
  instructions: Instructions,
  instant = false,
  time?: number,
): Promise<void>[] {
  const plan = planBeatWrites(instructions.writes, instant);
  const tasks = plan.dispatches.map(([target, events]) => {
    const initial =
      !instant &&
      !plan.immediateReplaceTargets.includes(target) &&
      ownEntry(instructions.text, target);
    const shown =
      initial && (ownEntry(instructions.extended, target) ?? 0) > 0
        ? instructions.extended![target]!
        : 0;
    const wordsAfter = initial && time != null ? (ui.wordsTime(time, target) - time) / 1000 : 0;
    return ui.text.change(
      "text write",
      target,
      initial ? [...countedFromLine(initial, wordsAfter), ...events] : events,
      instant,
      time,
      shown,
    );
  });
  if (instant) {
    for (const target of plan.immediateEraseTargets) {
      const events = ownEntry(instructions.writes, target);
      if (events) {
        tasks.push(ui.text.change("text write", target, events, true, time, 0));
      }
    }
  }
  return tasks;
}
