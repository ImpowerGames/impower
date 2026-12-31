import { afterEach, describe, expect, test, vi } from "vitest";
const bakes = vi.hoisted(() => ({ ended: [] as [string, string][] }));
vi.mock("../../src/morph/bake", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/morph/bake")>();
  return {
    ...actual,
    bakeMorphArtifactAsync: (input: MorphBakeInput, options: Parameters<typeof actual.bakeMorphArtifactAsync>[1]) =>
      actual.bakeMorphArtifactAsync(input, options).then(
        (artifact) => {
          bakes.ended.push([input.key, "baked"]);
          return artifact;
        },
        (error) => {
          bakes.ended.push([input.key, error?.name ?? String(error)]);
          throw error;
        },
      ),
  };
});
import { bakeMorphArtifact, bakeMorphArtifactAsync, MorphBakeTurns, type MorphBakeInput } from "../../src/morph/bake";
import { MorphBaker, type MorphBakerAnswer, type MorphBakerRequest, type MorphBakerWorker } from "../../src/morph/baker";
import { MorphGeometryStore } from "../../src/morph/service";
import type { MorphArtifact } from "../../src/morph/types";
import { installMorphWorker, type MorphWorkerScope } from "../../src/worker/installMorphWorker";
import { blink, portrait } from "./fixtures";

const input = (key: string, source = portrait()): MorphBakeInput => ({ source, selection: {}, recipes: [blink()], key });
const settle = (milliseconds = 0) => new Promise((resolve) => setTimeout(resolve, milliseconds));

class TestWorker {
  onmessage: ((event: any) => void) | null = null;
  onmessageerror: ((event: any) => void) | null = null;
  onerror: ((event: any) => void) | null = null;
  terminated = false;
  received: MorphBakerRequest[] = [];
  answered: MorphBakerAnswer[] = [];

  constructor(
    protected bakes: boolean,
    protected refuse?: MorphBakerRequest["type"],
  ) {
    const scope: MorphWorkerScope = { onmessage: null, postMessage: (answer) => this.answer(answer) };
    installMorphWorker(scope);
    this.deliver = (request) => scope.onmessage!({ data: request } as MessageEvent<MorphBakerRequest>);
  }

  protected deliver: (request: MorphBakerRequest) => void;

  postMessage(request: MorphBakerRequest) {
    if (request.type === this.refuse) throw new Error(`refused a ${request.type}`);
    this.received.push(structuredClone(request));
    if (this.bakes) setTimeout(() => !this.terminated && this.deliver(structuredClone(request)), 0);
  }

  answer(answer: MorphBakerAnswer) {
    this.answered.push(answer);
    setTimeout(() => this.onmessage?.({ data: structuredClone(answer) }), 0);
  }

  crash() {
    const event = new Event("error", { cancelable: true });
    this.onerror?.(event);
    return event;
  }

  terminate() {
    this.terminated = true;
  }

  keys() {
    return this.received.flatMap((request) => (request.type === "bake" ? [request.input.key] : []));
  }
}

function bakerWith({ bakes = true, refuse, ...options }: { bakes?: boolean; refuse?: MorphBakerRequest["type"]; restarts?: number; idleMilliseconds?: number } = {}) {
  const workers: TestWorker[] = [];
  const baker = new MorphBaker({
    ...options,
    start: () => {
      const worker = new TestWorker(bakes, refuse);
      workers.push(worker);
      return worker as unknown as MorphBakerWorker;
    },
  });
  const geometry = new MorphGeometryStore();
  const bake = (key: string, { signal = new AbortController().signal, source = portrait() } = {}) =>
    baker.bake(input(key, source), { signal, geometry: geometry.for("s"), source: "s" });
  return { baker, workers, bake };
}

afterEach(() => vi.restoreAllMocks());

describe("baking morphs on another thread (I-3569)", () => {
  test("answers with the picture and problems a bake on this thread finds, for readable and unreadable artwork", async () => {
    const { bake, workers } = bakerWith();
    const read = ({ key, status, rest, diagnostics }: MorphArtifact) => ({ key, status, rest, diagnostics: structuredClone(diagnostics) });
    const readable = await bake("a");
    expect(read(readable)).toEqual(read(bakeMorphArtifact(input("a"))));
    expect(readable.status).toBe("live");
    expect(read(await bake("b", { source: "not svg" }))).toEqual(read(bakeMorphArtifact(input("b", "not svg"))));
    expect(workers).toHaveLength(1);
    expect(workers[0]!.answered).toHaveLength(2);
  });

  test("leaves out what only a player reads, on the worker and on this thread", async () => {
    const full = bakeMorphArtifact(input("a"));
    expect(full.segments.length).toBeGreaterThan(0);
    expect(full.parts.length).toBeGreaterThan(0);
    const onWorker = await bakerWith().bake("a");
    const here = await new MorphBaker().bake(input("a"), { signal: new AbortController().signal, geometry: new MorphGeometryStore().for("s"), source: "s" });
    expect(here).toEqual(onWorker);
    expect([onWorker.parts, onWorker.segments, onWorker.frames]).toEqual([[], [], []]);
  });

  test("reports a bake that throws with its own message, without giving up the worker", async () => {
    const { baker, bake, workers } = bakerWith();
    const broken = { ...input("a"), recipes: [{ ...blink(), keyframes: undefined }] } as unknown as MorphBakeInput;
    let message = "";
    try {
      bakeMorphArtifact(broken);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).not.toBe("");
    await expect(baker.bake(broken, { signal: new AbortController().signal, geometry: new MorphGeometryStore().for("s"), source: "s" })).rejects.toThrow(message);
    await bake("b");
    expect(workers).toHaveLength(1);
    expect(workers[0]!.terminated).toBe(false);
  });

  test("bakes every picture on one worker, ends it when nothing is left to bake, and starts one again for a later picture", async () => {
    const { bake, workers } = bakerWith({ idleMilliseconds: 40 });
    await Promise.all(["a", "b", "c", "d"].map((key) => bake(key)));
    expect(workers).toHaveLength(1);
    expect(workers[0]!.terminated).toBe(false);
    await settle(120);
    expect(workers[0]!.terminated).toBe(true);
    await bake("e");
    expect(workers).toHaveLength(2);
    expect(workers[1]!.keys()).toEqual(["e"]);
  });

  test("tells the worker to stop a cancelled bake and ignores an answer already on its way", async () => {
    const { bake, workers } = bakerWith({ bakes: false });
    const controller = new AbortController();
    const cancelled = bake("a", { signal: controller.signal });
    const kept = bake("b");
    controller.abort(new Error("replaced"));
    await expect(cancelled).rejects.toThrow("replaced");
    expect(workers[0]!.received.at(-1)).toEqual({ type: "cancel", id: 1 });
    workers[0]!.answer({ id: 1, artifact: bakeMorphArtifact(input("a")) });
    workers[0]!.answer({ id: 2, artifact: bakeMorphArtifact(input("b")) });
    expect((await kept).key).toBe("b");
  });

  test("the worker stops a cancelled bake at its next turn and never answers for it", async () => {
    vi.spyOn(performance, "now").mockImplementation(((time) => () => (time += 100))(0));
    bakes.ended = [];
    const answers: MorphBakerAnswer[] = [];
    const scope: MorphWorkerScope = { onmessage: null, postMessage: (answer) => answers.push(answer) };
    installMorphWorker(scope);
    const send = (data: MorphBakerRequest) => scope.onmessage!({ data } as MessageEvent<MorphBakerRequest>);
    send({ type: "bake", id: 1, source: "s", input: input("a") });
    send({ type: "bake", id: 2, source: "s", input: input("b") });
    send({ type: "cancel", id: 1 });
    for (let i = 0; i < 500 && answers.length === 0; i++) await settle();
    await settle(20);
    expect(answers.map(({ id }) => id)).toEqual([2]);
    expect(bakes.ended).toEqual([
      ["a", "AbortError"],
      ["b", "baked"],
    ]);
  });

  test("after a crash bakes the pictures in hand on this thread and never sends them to a worker again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { bake, workers } = bakerWith({ bakes: false });
    const inHand = [bake("a"), bake("b")];
    expect(workers[0]!.crash().defaultPrevented).toBe(true);
    expect((await Promise.all(inHand)).map((artifact) => artifact.diagnostics)).toEqual([[], []]);
    expect(workers[0]!.terminated).toBe(true);
    expect((await bake("a")).key).toBe("a");
    expect(workers).toHaveLength(1);
    void bake("c").catch(() => {});
    expect(workers).toHaveLength(2);
    expect(workers[1]!.keys()).toEqual(["c"]);
  });

  test("restarts the worker a fixed number of times, then bakes on this thread for good", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { bake, workers } = bakerWith({ bakes: false, restarts: 2 });
    for (const key of ["a", "b", "c"]) {
      const baked = bake(key);
      workers.at(-1)!.crash();
      expect((await baked).key).toBe(key);
    }
    expect((await bake("d")).key).toBe("d");
    expect(workers).toHaveLength(3);
    expect(workers.every((worker) => worker.terminated)).toBe(true);
  });

  test("bakes on this thread when a worker cannot be started, trying once", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const start = vi.fn(() => {
      throw new Error("refused by the content security policy");
    });
    const baker = new MorphBaker({ start });
    const options = { signal: new AbortController().signal, geometry: new MorphGeometryStore().for("s"), source: "s" };
    expect((await baker.bake(input("a"), options)).key).toBe("a");
    expect((await baker.bake(input("b"), options)).key).toBe("b");
    expect(start).toHaveBeenCalledTimes(1);
  });

  test("ends the worker when it is stopped, and starts none afterwards", async () => {
    const { baker, bake, workers } = bakerWith({ bakes: false });
    const inHand = bake("a");
    baker.stop();
    await expect(inHand).rejects.toMatchObject({ name: "AbortError" });
    expect(workers[0]!.terminated).toBe(true);
    await expect(bake("b")).rejects.toMatchObject({ name: "AbortError" });
    expect(workers).toHaveLength(1);
  });

  test("stops the bakes it makes on this thread too, those a crashed worker left included", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(performance, "now").mockImplementation(((time) => () => (time += 50))(0));
    const alone = new MorphBaker();
    const here = alone.bake(input("a"), { signal: new AbortController().signal, geometry: new MorphGeometryStore().for("s"), source: "s" });
    alone.stop();
    await expect(here).rejects.toMatchObject({ name: "AbortError" });
    const { baker, bake, workers } = bakerWith({ bakes: false });
    const moved = bake("b");
    workers[0]!.crash();
    baker.stop();
    await expect(moved).rejects.toMatchObject({ name: "AbortError" });
  });

  test("bakes here a picture the worker would not take, and settles a cancel the worker would not take", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const refusing = bakerWith({ idleMilliseconds: 30, refuse: "bake" });
    expect((await refusing.bake("a")).key).toBe("a");
    await settle(80);
    expect(refusing.workers[0]!.terminated).toBe(true);
    const { bake } = bakerWith({ bakes: false, refuse: "cancel" });
    const controller = new AbortController();
    const cancelled = bake("b", { signal: controller.signal });
    controller.abort(new Error("replaced"));
    await expect(cancelled).rejects.toThrow("replaced");
  });

  test("ends the worker once its last bake is cancelled, unless another bake comes first", async () => {
    const { bake, workers } = bakerWith({ bakes: false, idleMilliseconds: 40 });
    const controller = new AbortController();
    const cancelled = bake("a", { signal: controller.signal });
    controller.abort(new Error("replaced"));
    await expect(cancelled).rejects.toThrow("replaced");
    await settle(20);
    const kept = bake("b");
    await settle(60);
    expect(workers[0]!.terminated).toBe(false);
    workers[0]!.answer({ id: 2, artifact: bakeMorphArtifact(input("b")) });
    await kept;
    await settle(100);
    expect(workers[0]!.terminated).toBe(true);
    expect(workers).toHaveLength(1);
  });

  test("treats a message from the worker that cannot be read as a crash", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { bake, workers } = bakerWith({ bakes: false });
    const inHand = bake("a");
    const event = new Event("messageerror", { cancelable: true });
    workers[0]!.onmessageerror?.(event);
    expect(event.defaultPrevented).toBe(true);
    expect((await inHand).key).toBe("a");
    expect(workers[0]!.terminated).toBe(true);
  });
});

describe("turns on the thread that edits", () => {
  test("a turn that starts after giving way ends at its own budget, so each long step gets one", async () => {
    const still = input("still", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path data-name="nose" d="M0,0L5,5L0,5Z"/></svg>`);
    let clock = 0;
    const turns = new MorphBakeTurns(8, () => clock);
    const next = turns.next.bind(turns);
    const gaveWayAt: number[] = [];
    turns.next = () => {
      gaveWayAt.push(clock);
      return next();
    };
    for (let i = 0; i < 6; i++) {
      await bakeMorphArtifactAsync(still, { turns });
      clock += 20;
    }
    expect(gaveWayAt).toEqual([20, 40, 60, 80, 100]);
  });

  test("bakes waiting for a turn get one each, with other work in between", async () => {
    const turns = new MorphBakeTurns(8);
    const order: string[] = [];
    const first = turns.next().then(() => {
      order.push("first bake");
      setImmediate(() => order.push("other work"));
    });
    const second = turns.next().then(() => order.push("second bake"));
    await Promise.all([first, second]);
    expect(order).toEqual(["first bake", "other work", "second bake"]);
  });

  test("pictures too short to give way on their own give way together", async () => {
    const still = input("still", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path data-name="nose" d="M0,0L5,5L0,5Z"/></svg>`);
    let time = 0;
    const turns = new MorphBakeTurns(8, () => (time += 2));
    let given = 0;
    let done = false;
    const other = () => {
      given += 1;
      if (!done) setTimeout(other, 0);
    };
    setTimeout(other, 0);
    for (let i = 0; i < 40; i++) await bakeMorphArtifactAsync(still, { turns });
    done = true;
    expect(given).toBeGreaterThanOrEqual(5);
  });
});
