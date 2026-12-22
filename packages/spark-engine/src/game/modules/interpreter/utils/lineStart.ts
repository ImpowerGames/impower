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
  mapLists(instructions.writes, (event) => ({ ...event, after: (event.after ?? 0) + seconds }));
};

export const layoutWaits = (instructions: Instructions | undefined): boolean =>
  Object.values(instructions?.layout ?? {}).some((events) => events.some((event) => event.wait));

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

export const orderLineStart = (instructions: Instructions): void => {
  const lists = instructions.image;
  if (!lists) {
    return;
  }
  const order = instructions.imageOrder;
  if (order) {
    const next = new Map<string, number>();
    const opening: string[] = [];
    const rest: string[] = [];
    for (const target of order) {
      const index = next.get(target) ?? 0;
      next.set(target, index + 1);
      (lists[target]?.[index]?.startsWithLine ? opening : rest).push(target);
    }
    instructions.imageOrder = [...opening, ...rest];
  }
  for (const target of Object.keys(lists)) {
    const list = ownList(lists, target) as ImageInstruction[];
    list.splice(0, list.length, ...list.filter((e) => e.startsWithLine), ...list.filter((e) => !e.startsWithLine));
  }
};
