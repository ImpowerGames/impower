import type { LoadAudioPlayerParams } from "../types/LoadAudioPlayerParams";

export interface AudioLoad {
  data: LoadAudioPlayerParams[];
  promise: Promise<unknown>;
}

export interface AudioWaitListener {
  current: () => boolean;
  wanted: () => boolean;
}

const loadId = (data: LoadAudioPlayerParams): string =>
  `${data.channel}/${data.key}/${data.src ?? ""}`;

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

  whenSettled(
    loads: AudioLoad[],
    timeoutSeconds: number,
    settled: () => void,
    listener: AudioWaitListener,
  ): void {
    const waiting = new Set(loads.filter(({ data }) => !data.some((d) => this.hasGivenUp(d))));
    let over = false;
    const finish = () => {
      if (!over) {
        over = true;
        settled();
      }
    };
    if (waiting.size === 0) {
      finish();
      return;
    }
    for (const load of [...waiting]) {
      void load.promise.then(() => {
        waiting.delete(load);
        if (waiting.size === 0) {
          finish();
        }
      });
    }
    if (timeoutSeconds > 0) {
      this._setTimeout(() => {
        if (over) {
          return;
        }
        if (listener.current()) {
          const missing = [...waiting]
            .flatMap(({ data }) => data)
            .filter((d) => !this.hasGivenUp(d));
          missing.forEach((d) => this.giveUp(d));
          if (missing.length > 0 && listener.wanted()) {
            console.warn(
              `spark-engine: audio still loading after ${Math.round(timeoutSeconds * 10) / 10}s: ${missing
                .map((d) => d.key)
                .join(", ")}`,
            );
          }
        }
        finish();
      }, timeoutSeconds * 1000);
    }
  }
}
