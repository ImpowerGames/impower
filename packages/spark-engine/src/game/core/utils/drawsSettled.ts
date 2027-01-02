import type { Instructions } from "../types/Instructions";

type BeatAudio = Instructions["audio"];

export const playsSound = (audio: BeatAudio): boolean =>
  Object.entries(audio ?? {}).some(
    ([target, events]) => target !== "typewriter" && events.length > 0,
  );

export const drawsSettled = (beat: Instructions): boolean =>
  !beat.load?.length &&
  !beat.cutscene?.length &&
  Object.values(beat.image ?? {}).every((events) => events.length === 0) &&
  !playsSound(beat.audio);
