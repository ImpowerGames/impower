import { bakeMorphArtifactAsync, MorphBakeTurns, type MorphBakeInput } from "./bake";
import type { MorphBake } from "./service";
import type { MorphArtifact } from "./types";

export type MorphBakerRequest =
  | { type: "bake"; id: number; source: string; input: MorphBakeInput }
  | { type: "cancel"; id: number };

export type MorphBakerAnswer = { id: number; artifact: MorphArtifact } | { id: number; error: string };

export const stillMorphArtifact = ({ paints: _paints, spreads: _spreads, ...artifact }: MorphArtifact): MorphArtifact => ({
  ...artifact,
  parts: [],
  visibility: {},
  schedules: {},
  segments: [],
  frames: [],
  apertures: [],
  apertureEdges: [],
  clipTargets: [],
});

export type MorphBakerWorker = Pick<Worker, "postMessage" | "terminate" | "onmessage" | "onmessageerror" | "onerror">;

export interface MorphBakerOptions {
  start?: () => MorphBakerWorker;
  restarts?: number;
  idleMilliseconds?: number;
  turnMilliseconds?: number;
}

interface MorphBakerJob {
  key: string;
  answer(artifact: MorphArtifact): void;
  refuse(error: unknown): void;
  bakeHere(): void;
}

const stoppedError = () => new DOMException("The morph baker was stopped.", "AbortError");

export class MorphBaker {
  protected worker?: MorphBakerWorker;
  protected jobs = new Map<number, MorphBakerJob>();
  protected crashed = new Set<string>();
  protected startsLeft: number;
  protected stopped = false;
  protected stopping = new AbortController();
  protected idle?: ReturnType<typeof setTimeout>;
  protected serial = 0;
  protected turns: MorphBakeTurns;
  protected idleMilliseconds: number;

  constructor(protected options: MorphBakerOptions = {}) {
    this.startsLeft = 1 + (options.restarts ?? 2);
    this.idleMilliseconds = options.idleMilliseconds ?? 10_000;
    this.turns = new MorphBakeTurns(options.turnMilliseconds ?? 8);
  }

  readonly bake: MorphBake = (input, { signal, geometry, source }) =>
    new Promise<MorphArtifact>((resolve, reject) => {
      signal.throwIfAborted();
      if (this.stopped) throw stoppedError();
      const bakeHere = () => {
        bakeMorphArtifactAsync(input, { signal: AbortSignal.any([signal, this.stopping.signal]), geometry, turns: this.turns })
          .then(stillMorphArtifact)
          .then(resolve, reject);
      };
      const worker = this.crashed.has(input.key) ? undefined : this.running();
      if (!worker) {
        bakeHere();
        return;
      }
      const id = ++this.serial;
      const cancel = () => {
        this.settle(id);
        reject(signal.reason);
        this.post(worker, { type: "cancel", id });
      };
      const done = () => signal.removeEventListener("abort", cancel);
      this.jobs.set(id, {
        key: input.key,
        answer: (artifact) => {
          done();
          resolve(artifact);
        },
        refuse: (error) => {
          done();
          reject(error);
        },
        bakeHere: () => {
          done();
          bakeHere();
        },
      });
      signal.addEventListener("abort", cancel, { once: true });
      if (!this.post(worker, { type: "bake", id, source, input })) this.settle(id)?.bakeHere();
    });

  protected post(worker: MorphBakerWorker, request: MorphBakerRequest): boolean {
    try {
      worker.postMessage(request);
      return true;
    } catch (error) {
      console.error(error);
      return false;
    }
  }

  stop() {
    this.stopped = true;
    this.stopping.abort(stoppedError());
    const jobs = this.release();
    for (const job of jobs) job.refuse(stoppedError());
  }

  protected running(): MorphBakerWorker | undefined {
    clearTimeout(this.idle);
    if (this.worker) return this.worker;
    if (this.startsLeft === 0 || !this.options.start) return undefined;
    let worker: MorphBakerWorker;
    try {
      worker = this.options.start();
    } catch (error) {
      console.error(error);
      this.startsLeft = 0;
      return undefined;
    }
    worker.onmessage = ({ data }: MessageEvent<MorphBakerAnswer>) => {
      if (this.worker !== worker) return;
      const job = this.settle(data.id);
      if ("error" in data) job?.refuse(new Error(data.error));
      else job?.answer(data.artifact);
    };
    const crash = (event: Event) => {
      event.preventDefault();
      console.error(event);
      if (this.worker === worker) this.crash();
    };
    worker.onerror = crash;
    worker.onmessageerror = crash;
    return (this.worker = worker);
  }

  protected crash() {
    this.startsLeft -= 1;
    const jobs = this.release();
    for (const job of jobs) this.crashed.add(job.key);
    for (const job of jobs) job.bakeHere();
  }

  protected settle(id: number): MorphBakerJob | undefined {
    const job = this.jobs.get(id);
    this.jobs.delete(id);
    clearTimeout(this.idle);
    if (this.jobs.size === 0) this.idle = setTimeout(() => this.release(), this.idleMilliseconds);
    return job;
  }

  protected release(): MorphBakerJob[] {
    clearTimeout(this.idle);
    this.worker?.terminate();
    this.worker = undefined;
    const jobs = [...this.jobs.values()];
    this.jobs.clear();
    return jobs;
  }
}
