import type { LoadAudioPlayerParams } from "../types/LoadAudioPlayerParams";

export interface AudioLoad {
  data: LoadAudioPlayerParams[];
  promise: Promise<unknown>;
}

export interface AudioLoadLimitHost {
  getEpoch(): number;
  getPage(): number;
  superseded(epoch: number): boolean;
  getBeatTimeoutSeconds(): number;
  setTimeout(handler: () => void, timeoutMs: number): unknown;
  loadAllAudio(dataArray: LoadAudioPlayerParams[]): Promise<boolean | void>;
}

const loadId = (data: LoadAudioPlayerParams): string =>
  `${data.channel}/${data.key}/${data.src ?? ""}`;

export class AudioLoadLimit {
  private readonly _host: AudioLoadLimitHost;

  private _givenUp = new Set<string>();

  private _run = 0;

  constructor(host: AudioLoadLimitHost) {
    this._host = host;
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

  dropWaits(): void {
    this._run += 1;
  }

  load(data: LoadAudioPlayerParams): AudioLoad {
    return { data: [data], promise: this._host.loadAllAudio([data]) };
  }

  whenSettled(
    loads: AudioLoad[],
    settled: () => void,
    wanted: () => boolean,
    timeoutSeconds = this._host.getBeatTimeoutSeconds(),
  ): void {
    const waiting = new Set(loads.filter(({ data }) => !data.some((d) => this.hasGivenUp(d))));
    const epoch = this._host.getEpoch();
    const page = this._host.getPage();
    const run = this._run;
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
      this._host.setTimeout(() => {
        if (over) {
          return;
        }
        if (
          this._run === run &&
          !this._host.superseded(epoch) &&
          this._host.getPage() === page
        ) {
          this.giveUpOverdue([...waiting], timeoutSeconds, wanted());
        }
        finish();
      }, timeoutSeconds * 1000);
    }
  }

  private giveUpOverdue(overdue: AudioLoad[], timeoutSeconds: number, warns: boolean): void {
    const missing = overdue.flatMap(({ data }) => data).filter((d) => !this.hasGivenUp(d));
    missing.forEach((d) => this.giveUp(d));
    if (missing.length > 0 && warns) {
      console.warn(
        `spark-engine: audio still loading after ${Math.round(timeoutSeconds * 10) / 10}s: ${missing
          .map((d) => d.key)
          .join(", ")}`,
      );
    }
  }
}
