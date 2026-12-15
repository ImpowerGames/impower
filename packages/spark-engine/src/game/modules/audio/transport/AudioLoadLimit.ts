import type { LoadAudioPlayerParams } from "../types/LoadAudioPlayerParams";

export interface AudioLoad {
  data: LoadAudioPlayerParams[];
  promise: Promise<unknown>;
}

const loadId = (data: LoadAudioPlayerParams): string => `${data.channel}/${data.key}`;

export class AudioLoadLimit {
  private readonly _setTimeout: (handler: () => void, timeoutMs: number) => unknown;

  private _givenUp = new Set<string>();

  constructor(setTimeout: (handler: () => void, timeoutMs: number) => unknown) {
    this._setTimeout = setTimeout;
  }

  giveUp(data: LoadAudioPlayerParams): void {
    this._givenUp.add(loadId(data));
  }

  arrived(data: LoadAudioPlayerParams): void {
    this._givenUp.delete(loadId(data));
  }

  hasGivenUp(data: LoadAudioPlayerParams): boolean {
    return this._givenUp.has(loadId(data));
  }

  within(loads: AudioLoad[], timeoutSeconds: number): Promise<void> {
    const waiting = new Set(loads.filter(({ data }) => !data.some((d) => this.hasGivenUp(d))));
    const all = Promise.all(
      [...waiting].map((load) => load.promise.then(() => waiting.delete(load))),
    ).then(() => undefined);
    if (waiting.size === 0 || !(timeoutSeconds > 0)) {
      return all;
    }
    return Promise.race([
      all,
      new Promise<void>((resolve) => {
        this._setTimeout(() => {
          for (const { data } of waiting) {
            data.forEach((d) => this.giveUp(d));
          }
          resolve();
        }, timeoutSeconds * 1000);
      }),
    ]);
  }
}
