import type { ImageInstruction, IInstruction, WithInstruction } from "../../../core/types/Instruction";
import type { Instructions } from "../../../core/types/Instructions";
import { ownEntry, ownList } from "../../../core/utils/ownEntry";

type Placed = Pick<IInstruction, "after" | "afterIsBeatOffset">;

const later = <T extends Placed>(event: T, seconds: number): T =>
  event.after == null
    ? { ...event, after: seconds, afterIsBeatOffset: true }
    : { ...event, after: event.after + seconds };

const laterWithEntries = <T extends Placed & { with?: WithInstruction[] }>(event: T, seconds: number): T => ({
  ...later(event, seconds),
  ...(event.with ? { with: event.with.map((entry) => later(entry, seconds)) } : {}),
});

const mapLists = <T>(lists: Record<string, T[]> | undefined, map: (event: T) => T): void => {
  for (const list of Object.values(lists ?? {})) {
    list.splice(0, list.length, ...list.map(map));
  }
};

const delayLineStart = (instructions: Instructions, seconds: number): void => {
  mapLists(instructions.image, (event) => (event.startsWithLine ? laterWithEntries(event, seconds) : event));
  mapLists(instructions.layout, (event) => laterWithEntries(event, seconds));
  mapLists(instructions.writes, (event) => ({
    ...event,
    after: (event.after ?? 0) + seconds,
    wordsAfter: (event.wordsAfter ?? 0) + seconds,
  }));
};

export const joinWordHolds = (into: Instructions, first: Instructions, second: Instructions): void => {
  const hold = first.wordsAfter ?? 0;
  if (hold > 0) {
    delayLineStart(second, hold);
  }
  const total = hold + (second.wordsAfter ?? 0);
  if (total > 0) {
    into.wordsAfter = total;
  }
};

type TargetedImage = [target: string, event: ImageInstruction];

const writtenImages = (lists: NonNullable<Instructions["image"]>, order: readonly string[]): TargetedImage[] => {
  const next = new Map<string, number>();
  return order.flatMap((target) => {
    const index = next.get(target) ?? 0;
    next.set(target, index + 1);
    const event = ownEntry(lists, target)?.[index];
    return event ? [[target, event] satisfies TargetedImage] : [];
  });
};

const openingPart = (written: readonly TargetedImage[]): ReadonlySet<ImageInstruction> => {
  const last = written.findLastIndex(([, event]) => event.startsWithLine);
  const lastOf = new Map<string, number>(written.flatMap(([target, event], i) => (event.startsWithLine ? [[target, i] as const] : [])));
  const behindWords = new Set<string>();
  return new Set(
    written.flatMap(([target, event], i) => {
      if (event.startsWithLine) {
        return [event];
      }
      if (event.control !== "animate") {
        behindWords.add(target);
        return [];
      }
      return i < (behindWords.has(target) ? (lastOf.get(target) ?? -1) : last) ? [event] : [];
    }),
  );
};

export const orderLineStart = (instructions: Instructions): void => {
  const lists = instructions.image;
  if (!lists) {
    return;
  }
  const order = instructions.imageOrder;
  const written = writtenImages(lists, order ?? Object.entries(lists).flatMap(([target, events]) => events.map(() => target)));
  const part = openingPart(written);
  if (order) {
    const targets = (opening: boolean) => written.flatMap(([target, event]) => (part.has(event) === opening ? [target] : []));
    instructions.imageOrder = [...targets(true), ...targets(false)];
  }
  for (const target of Object.keys(lists)) {
    const list = ownList(lists, target);
    list.splice(0, list.length, ...list.filter((e) => part.has(e)), ...list.filter((e) => !part.has(e)));
  }
};
