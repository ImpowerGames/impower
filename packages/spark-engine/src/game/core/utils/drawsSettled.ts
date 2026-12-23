import type { Instructions } from "../types/Instructions";

export const drawsSettled = (beat: Instructions): boolean =>
  !beat.load?.length &&
  !beat.cutscene?.length &&
  Object.values(beat.image ?? {}).every((events) => events.length === 0) &&
  Object.entries(beat.audio ?? {}).every(
    ([target, events]) => target === "typewriter" || events.length === 0,
  );
