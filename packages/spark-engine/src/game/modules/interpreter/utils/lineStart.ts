import type { ImageInstruction, IInstruction, WithInstruction } from "../../../core/types/Instruction";
import type { Instructions } from "../../../core/types/Instructions";
import { ownList } from "../../../core/utils/ownEntry";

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

const openingPart = (list: readonly ImageInstruction[]): ReadonlySet<ImageInstruction> => {
  const last = list.findLastIndex((event) => event.startsWithLine);
  return new Set(list.filter((event, i) => event.startsWithLine || (event.control === "animate" && i < last)));
};

export const orderLineStart = (instructions: Instructions): void => {
  const lists = instructions.image;
  if (!lists) {
    return;
  }
  const openings = new Map(Object.keys(lists).map((target) => [target, openingPart(ownList(lists, target))]));
  const order = instructions.imageOrder;
  if (order) {
    const next = new Map<string, number>();
    const opening: string[] = [];
    const rest: string[] = [];
    for (const target of order) {
      const index = next.get(target) ?? 0;
      next.set(target, index + 1);
      const event = lists[target]?.[index];
      (event && openings.get(target)?.has(event) ? opening : rest).push(target);
    }
    instructions.imageOrder = [...opening, ...rest];
  }
  for (const [target, part] of openings) {
    const list = ownList(lists, target);
    list.splice(0, list.length, ...list.filter((e) => part.has(e)), ...list.filter((e) => !part.has(e)));
  }
};
