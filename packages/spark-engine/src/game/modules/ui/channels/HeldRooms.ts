import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { HELD_ROOM_ATTRIBUTE, PRESENCE_ATTRIBUTE } from "@impower/sparkdown/src/compiler/syntax";
import type { TextEffect } from "@impower/sparkdown/src/compiler/types";
import type { TextInstruction } from "../../../core/types/Instruction";
import type { Element } from "../classes/helpers/Element";
import { WriteTextMessage } from "../classes/messages/WriteTextMessage";
import type { BeatComposer } from "../compose/BeatComposer";
import type { PresenceTimeline } from "../compose/PresenceTimeline";
import { hostsOf, type MountedLayouts } from "../navigation/MountedLayouts";
import type { ElementTree } from "../tree/ElementTree";
import type { ElementState } from "../types/ElementState";
import type { StreamRecorder } from "./StreamRecorder";

export interface HeldRoomParts {
  readonly recorder: Pick<StreamRecorder, "line" | "linesAhead">;
  readonly layouts: Pick<MountedLayouts, "around" | "values">;
  readonly tree: Pick<ElementTree, "attached" | "lineTargets">;
  readonly timeline: Pick<PresenceTimeline, "contentsOf" | "losesContent">;
  readonly composer: Pick<BeatComposer, "flush">;
}

export interface HeldRoomPort {
  simulating(): boolean;
  partTargetLive(element: Element): boolean;
  noteHidden(element: Element, hidden: boolean): void;
  updateElement(element: Element, state: ElementState): void;
  textEffectsFor(instructions: readonly TextInstruction[]): Record<string, TextEffect> | undefined;
  emitSettled<R>(request: RequestMessage<string, unknown, R>): Promise<R | undefined>;
}

interface HeldRoom {
  target: string;
  signature: string;
}

interface PlannedRoom {
  target: string;
  events: TextInstruction[];
}

export class HeldRooms {
  protected readonly _rooms = new Map<Element, HeldRoom>();

  protected _putOff?: { due: boolean };

  constructor(
    protected readonly _parts: HeldRoomParts,
    protected readonly _port: HeldRoomPort,
  ) {}

  holds(element: Element): boolean {
    return this._rooms.has(element);
  }

  release(element: Element): boolean {
    return this._rooms.delete(element);
  }

  clear(): void {
    this._rooms.clear();
  }

  rewriteNext(affected: (element: Element) => boolean = () => true): void {
    for (const [element, room] of this._rooms) {
      if (affected(element)) {
        room.signature = "";
      }
    }
  }

  keeps(element: Element): boolean {
    return this.planned(element).has(element);
  }

  holdOnce(): void {
    this._putOff ??= { due: false };
  }

  holdEachLine(): void {
    const due = this._putOff?.due;
    this._putOff = undefined;
    if (due) {
      this.hold();
    }
  }

  hold(settled?: Element): void {
    if (this._port.simulating()) {
      return;
    }
    if (this._putOff) {
      this._putOff.due = true;
      return;
    }
    const plan = this.planned(settled);
    for (const [element, room] of [...this._rooms]) {
      const next = plan.get(element);
      const attached = this._parts.tree.attached(element);
      if (next && attached && room.signature === JSON.stringify(next)) {
        plan.delete(element);
        continue;
      }
      this._rooms.delete(element);
      if (!next && attached) {
        this.empty(element, room);
      }
    }
    for (const [element, next] of plan) {
      this.fill(element, next);
    }
  }

  protected empty(element: Element, { target }: HeldRoom): void {
    this._port.updateElement(element, {
      ...(this._parts.timeline.contentsOf(element).size === 0 ? { style: { display: "none" } } : {}),
      attributes: { text: null, [HELD_ROOM_ATTRIBUTE]: null },
    });
    this._parts.composer.flush();
    this.clearText(element, target);
  }

  protected fill(element: Element, next: PlannedRoom): void {
    const { target, events } = next;
    this._rooms.set(element, { target, signature: JSON.stringify(next) });
    this._port.noteHidden(element, true);
    this._port.updateElement(element, {
      style: { display: null },
      attributes: {
        text: events.map((event) => event.text).join(""),
        [HELD_ROOM_ATTRIBUTE]: "",
        [PRESENCE_ATTRIBUTE]: null,
      },
    });
    this._parts.composer.flush();
    this.clearText(element, target);
    const textEffects = this._port.textEffectsFor(events);
    void this._port.emitSettled(
      WriteTextMessage.type.request({
        target,
        instructions: events,
        ...(textEffects ? { textEffects } : {}),
        instant: false,
        held: true,
        elements: [element.id],
      }),
    );
  }

  protected clearText(element: Element, target: string): void {
    void this._port.emitSettled(
      WriteTextMessage.type.request({ target, instructions: [], instant: true, elements: [element.id] }),
    );
  }

  protected planned(settled?: Element): Map<Element, PlannedRoom> {
    const { recorder, layouts, tree, timeline } = this._parts;
    const plan = new Map<Element, PlannedRoom>();
    for (const mounted of layouts.values()) {
      const ahead = recorder.linesAhead(mounted.key);
      if (ahead.length === 0 || !this._port.partTargetLive(mounted.element)) {
        continue;
      }
      const hosts = hostsOf(mounted);
      const owns = (element: Element) => {
        const showing = layouts.around(element);
        return showing !== undefined && hosts.includes(showing);
      };
      const claimed = new Set<Element>();
      const lines = recorder.line ? [recorder.line, ...ahead] : ahead;
      const first = lines.length - ahead.length;
      for (const [index, { text, ...line }] of lines.entries()) {
        for (const [target, events] of Object.entries(text)) {
          if (target.startsWith("choice ")) {
            continue;
          }
          for (const element of tree.lineTargets(target, line)) {
            if (claimed.has(element) || !owns(element)) {
              continue;
            }
            claimed.add(element);
            if (
              index >= first &&
              timeline.contentsOf(element).size === 0 &&
              (element === settled || !timeline.losesContent(element))
            ) {
              plan.set(element, { target, events });
            }
          }
        }
      }
    }
    return plan;
  }
}
