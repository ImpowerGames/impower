import type { PresenceMotion } from "../classes/messages/PresenceElementsMessage";
import type { OwnedMotion } from "../types/OwnedMotion";

export interface Departing {
  leave?: unknown;
  retiring?: { name?: string; swaps?: boolean };
}

export const departsTogether = ({ leave, retiring }: Departing): boolean =>
  Boolean(leave) || (retiring !== undefined && !retiring.name && !retiring.swaps);

export interface MotionFlags {
  lifts?: true;
  removed?: true;
  returns?: true;
}

export const motionFlags = <E extends { id: string }>(
  elements: readonly E[],
  motions: ReadonlyMap<E, Departing & { returns?: boolean }>,
  presence: PresenceMotion,
  keepsRoom: (element: E) => boolean,
): Map<string, MotionFlags> =>
  new Map(
    elements.map((element) => {
      const motion = motions.get(element) ?? {};
      const lifts = presence === "hide" && departsTogether(motion) && !keepsRoom(element);
      return [element.id, { ...(lifts ? { lifts } : {}), ...(lifts && motion.retiring ? { removed: true } : {}), ...(motion.returns ? { returns: true } : {}) }];
    }),
  );

export const grouped = <E>(elements: readonly E[], groupOf: (element: E) => unknown): E[][] => {
  const groups = new Map<unknown, E[]>();
  for (const element of elements) {
    const group = groupOf(element);
    groups.set(group, [...(groups.get(group) ?? []), element]);
  }
  return [...groups.values()];
};

export const joined = async <E>(sets: readonly Promise<Set<E>>[]): Promise<Set<E>> =>
  new Set((await Promise.all(sets)).flatMap((set) => [...set]));

export const leavesInTurn = (motion: OwnedMotion): boolean => motion.phase === "leave" && !motion.late;

export const removesInTurn = (motion: OwnedMotion): boolean => Boolean(motion.removes) && !motion.late;

export const endingAlone = (motion: OwnedMotion): OwnedMotion => {
  let done = false;
  const once = (end: () => void) => () => {
    if (!done) {
      done = true;
      end();
    }
  };
  return { ...motion, late: true, finish: once(motion.finish), settle: once(motion.settle) };
};

export const begin = (motion: OwnedMotion): void => {
  if (motion.started) {
    return;
  }
  motion.started = motion.start();
  if (motion.late) {
    void motion.started.then(motion.finish, motion.settle);
  }
};

export class LineStart {
  protected _motions: OwnedMotion[] = [];

  protected _works: (() => void)[] = [];

  get empty(): boolean {
    return this._motions.length === 0 && this._works.length === 0;
  }

  add(motion: OwnedMotion): void {
    this._motions.push(motion);
  }

  run(work: () => void): void {
    this._works.push(work);
  }

  start(waits: (motion: OwnedMotion) => boolean): void {
    const motions = this._motions.splice(0);
    const works = this._works.splice(0);
    motions.filter((motion) => motion.phase === "leave").forEach(begin);
    works.forEach((work) => work());
    motions.filter((motion) => motion.phase !== "leave" && !waits(motion)).forEach(begin);
  }
}
