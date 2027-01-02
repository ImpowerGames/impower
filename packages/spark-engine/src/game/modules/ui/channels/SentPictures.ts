import type { ImageInstruction } from "../../../core/types/Instruction";
import type { Element } from "../classes/helpers/Element";
import type { WriteImageMessage } from "../classes/messages/WriteImageMessage";
import type { ImageState } from "../types/ImageState";
import { showsLater } from "../utils/laterArrivals";
import { beatOffset, heldPose, withEntries, type AnimationContext } from "../utils/lineAnimations";
import { recordPictures, shownPicture } from "../utils/pictureRecords";
import { pictureParts } from "../utils/pictureSequence";

export type PictureRequest = ReturnType<typeof WriteImageMessage.type.request>;

interface SentEvent {
  event: ImageInstruction;
  written: number;
  id?: string | number;
  params: { time?: number };
}

interface PlaceTimeline {
  before: ImageState[];
  events: SentEvent[];
}

type Keeps = (element: Element) => boolean;

export interface SentPicturesPort {
  simulating(): boolean;
  now(): number;
  context(): AnimationContext;
  wordsTime(time: number | undefined): number | undefined;
  record(target: string): readonly ImageState[];
  leavesUndrawn(target: string): boolean;
  dropLeft(target: string, from: number): (string | number)[];
  redraw(target: string, sequence: ImageInstruction[] | null, kept: Keeps, last: ImageInstruction | undefined): void;
}

const dueAt = ({ event, written, params }: SentEvent): number => (params.time ?? written) + (event.after ?? 0) * 1000;

const bringsPicture = ({ event }: SentEvent): boolean => event.control === "show" && Boolean(event.assets?.length);

const lastPicture = (events: readonly ImageState[]): ImageState | undefined =>
  events.findLast((e) => e.control === "show" && e.assets?.length);

export class SentPictures {
  protected readonly _undrawn = new Set<string>();

  protected readonly _sent = new Map<string, PlaceTimeline>();

  constructor(protected readonly _port: SentPicturesPort) {}

  settle(): void {
    this._sent.clear();
  }

  retime(requests: ReadonlySet<string | number>, time: number): void {
    for (const event of [...this._sent.values()].flatMap(({ events }) => events)) {
      if (event.id !== undefined && requests.has(event.id) && (event.params.time ?? time) < time) {
        event.params = { ...event.params, time };
      }
    }
  }

  restart(target: string): void {
    this._sent.delete(target);
  }

  forget(target: string): void {
    this._undrawn.delete(target);
    this._sent.delete(target);
  }

  open(target: string): void {
    const { before, events } = this._sent.get(target) ?? { before: structuredClone([...this._port.record(target)]), events: [] };
    const now = this._port.now();
    const pending = events.findIndex((e) => dueAt(e) > now);
    const past = events.splice(0, pending < 0 ? events.length : pending);
    this._sent.set(target, { before: recordPictures(before, past.map(({ event }) => event)), events });
  }

  note(target: string, sequence: ImageInstruction[], time: number | undefined, requests: readonly PictureRequest[]): void {
    const written = this._port.now();
    const events = pictureParts(sequence, false).flatMap((part, i) => {
      const { id, params } = requests[i] ?? { params: { time: part.startsWithLine ? time : this._port.wordsTime(time) } };
      return part.sequence.map((event) => ({ event, written, id, params }));
    });
    this._sent.get(target)?.events.push(...events);
  }

  takeBack(target: string, from = this._port.now(), kept: Keeps = () => false): boolean {
    if (this._port.simulating()) {
      return false;
    }
    const left = this._port.dropLeft(target, from);
    const sent = this._sent.get(target);
    const unsent = ({ id }: SentEvent) => id !== undefined && left.includes(id);
    const early = sent?.events.filter((e) => bringsPicture(e) && (dueAt(e) > from || (unsent(e) && dueAt(e) >= from))) ?? [];
    if (sent) {
      sent.events = sent.events.filter((e) => !early.includes(e));
    }
    if (early.every(unsent)) {
      return left.length > 0;
    }
    const visible = this.visibleAt(target, from);
    const last = lastPicture(this.recordedAt(target, from));
    this._port.redraw(target, visible ? [this.standing(visible)] : null, kept, last && this.standing(last));
    return true;
  }

  noteUndrawn(target: string, sequence: readonly ImageInstruction[], timed: boolean): void {
    const show = this._port.simulating() ? undefined : sequence.find((event) => event.control === "show");
    if (show && showsLater(show, timed, this._port.context()) && this._port.leavesUndrawn(target)) {
      this._undrawn.add(target);
    }
  }

  withUndrawn(target: string, sequence: ImageInstruction[], time: number | undefined, kept: Keeps): ImageInstruction[] {
    if (this._port.simulating()) {
      return sequence;
    }
    const opening = sequence.find((e) => e.control !== "animate");
    if (opening?.control === "hide" && !opening.assets?.length && this.takeBack(target, this.startOf(opening, time), kept)) {
      this._undrawn.add(target);
    }
    const at = this._undrawn.has(target) ? sequence.findIndex((e) => e.control === "show") : -1;
    const show = sequence[at];
    if (!show) {
      return sequence;
    }
    this._undrawn.delete(target);
    const picture = show.assets?.length
      ? undefined
      : lastPicture(recordPictures(structuredClone([...this._port.record(target)]), sequence.slice(0, at)));
    if (!picture) {
      return sequence;
    }
    const { after, startsWithLine, place } = show;
    const drawn: ImageInstruction = {
      ...this.standing(picture),
      ...(after != null ? { after } : {}),
      ...beatOffset(show),
      ...(startsWithLine ? { startsWithLine } : {}),
      ...(place ? { place } : {}),
    };
    return [...sequence.slice(0, at), drawn, ...sequence.slice(at)];
  }

  protected recordedAt(target: string, from: number): readonly ImageState[] {
    const sent = this._sent.get(target);
    return sent
      ? recordPictures(structuredClone(sent.before), sent.events.filter((e) => dueAt(e) <= from).map(({ event }) => event))
      : this._port.record(target);
  }

  protected visibleAt(target: string, from: number): ImageState | undefined {
    return shownPicture(this.recordedAt(target, from));
  }

  protected standing({ with: played, ...picture }: ImageState): ImageState {
    const pose = heldPose(this._port.context(), withEntries({ with: played }));
    return { ...picture, ...(pose.length > 0 ? { with: pose } : {}) };
  }

  protected startOf(event: ImageInstruction, time: number | undefined): number {
    const line = event.startsWithLine ? time : this._port.wordsTime(time);
    return (line ?? this._port.now()) + (event.after ?? 0) * 1000;
  }
}
