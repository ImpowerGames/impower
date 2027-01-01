import type { ImageInstruction, IInstruction, LayoutInstruction, TextInstruction, WithInstruction } from "../../../core/types/Instruction";
import type { Instructions } from "../../../core/types/Instructions";
import { ownEntry, ownList, setOwnEntry } from "../../../core/utils/ownEntry";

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
  for (const [target, list] of Object.entries(lists ?? {})) {
    setOwnEntry(lists!, target, list.map(map));
  }
};

const mapLayout = (instructions: Instructions, map: (event: LayoutInstruction) => LayoutInstruction): void => {
  if (instructions.layout) {
    instructions.layout = instructions.layout.map(map);
  }
};

const laterText = (event: TextInstruction, seconds: number): TextInstruction => ({
  ...event,
  after: (event.after ?? 0) + seconds,
  wordsAfter: (event.wordsAfter ?? 0) + seconds,
});

export const holdOpenings = ({ text }: Instructions): void => {
  for (const events of Object.values(text ?? {})) {
    const hold = events.at(-1)?.wordsAfter ?? 0;
    events.forEach((event, i) => {
      const held = event.wordsAfter ?? 0;
      if (held < hold) {
        events[i] = laterText(event, hold - held);
      }
    });
  }
};

const afterWait = (event: TextInstruction): TextInstruction => ({ ...event, afterWait: true });

export const holdTextsAfter = (
  { text }: Instructions,
  targets: ReadonlySet<string>,
  shown: WeakSet<TextInstruction>,
): void => {
  for (const target of text ? targets : []) {
    setOwnEntry(text!, target, ownList(text!, target).map((event) => (shown.has(event) ? event : afterWait(event))));
  }
};

const startsSomething = ({ text, writes, image, audio }: Instructions): boolean =>
  Boolean(image || audio) ||
  [...Object.values(text ?? {}), ...Object.values(writes ?? {})].some((events) => events.some((event) => event.text.trim().length > 0));

const releaseWords = (instructions: Instructions): void => {
  mapLists(instructions.text, ({ afterWait: _afterWait, ...event }) => event);
  mapLayout(instructions, ({ holdsWords: _holdsWords, ...event }) => event);
};

export const joinLayoutWaits = ({ layout, text, choices = [] }: Instructions, second: Instructions): void => {
  const waits = (layout ?? []).filter((event) => event.wait);
  const wordsBefore = second.choices && Object.keys(text ?? {}).some((target) => !choices.includes(target));
  if (wordsBefore && !waits.some((event) => event.holdsWords)) {
    releaseWords(second);
    return;
  }
  if (waits.length === 0 || !startsSomething(second)) {
    return;
  }
  for (const event of waits) {
    event.holdsWords = true;
  }
  mapLists(second.text, afterWait);
};

export const holdForLayouts = (instructions: Instructions, endOf: (event: LayoutInstruction) => number): void => {
  const layout = instructions.layout ?? [];
  if (!layout.some((event) => event.wait)) {
    return;
  }
  const end = Math.max(...layout.map(endOf));
  const held = instructions.wordsAfter ?? 0;
  const seconds = end - held;
  if (seconds > 0) {
    instructions.timed = true;
    if (layout.some((event) => event.holdsWords)) {
      instructions.wordsAfter = end;
      mapLists(instructions.text, (event) => (event.afterWait ? laterText(event, seconds) : event));
      mapLists(instructions.writes, (event) => (event.reached ? laterText(event, seconds) : event));
    } else {
      instructions.end = Math.max(instructions.end, seconds);
    }
  }
  releaseWords(instructions);
};

const delayLineStart = (instructions: Instructions, seconds: number): void => {
  mapLists(instructions.image, (event) => (event.startsWithLine ? laterWithEntries(event, seconds) : event));
  mapLayout(instructions, (event) => laterWithEntries(event, seconds));
  mapLists(instructions.text, (event) => laterText(event, seconds));
  mapLists(instructions.writes, (event) => laterText(event, seconds));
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
