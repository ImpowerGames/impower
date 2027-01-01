import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { playSenders } from "../../../src/main/workers/playSenders";
import { WorkerGameLink } from "../../../src/main/workers/WorkerGameLink";

const note = (method: string) => ({ jsonrpc: "2.0", method, params: {}, epoch: 1 }) as const;

const connect = () => {
  const posted: any[] = [];
  const state = { plays: true };
  const senders = playSenders({ postMessage: (message) => void posted.push(message) }, () => state.plays);
  return { posted, state, ...senders };
};

describe("what one click sends from PLAY's game to the page (#5055)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("goes as one post, with what the game sends before its task ends", async () => {
    const { posted, send, together } = connect();
    together(() => {
      send(note("ui/first"));
      send(note("ui/second"));
    });
    await Promise.resolve();
    send(note("ui/last"));
    expect(posted).toEqual([]);
    vi.runAllTimers();
    expect(posted).toHaveLength(1);
    send(note("ui/after"));
    expect(posted).toHaveLength(2);
    const received: string[] = [];
    const listened: string[] = [];
    const link = new WorkerGameLink({ addEventListener: () => {} } as never);
    link.attach((message: any) => void received.push(message.method));
    link.addListener("ui/second", (message) => void listened.push(message.method));
    (link as any).onMessage({ data: posted[0] });
    expect(received).toEqual(["ui/first", "ui/second", "ui/last"]);
    expect(listened).toEqual(["ui/second"]);
  });

  test("still goes when the work throws", () => {
    const { posted, send, together } = connect();
    expect(() =>
      together(() => {
        send(note("ui/first"));
        throw new Error("the story failed");
      }),
    ).toThrow("the story failed");
    vi.runAllTimers();
    expect(posted).toHaveLength(1);
  });

  test("does not go once the game no longer plays", () => {
    const { posted, state, send, together } = connect();
    together(() => send(note("ui/first")));
    state.plays = false;
    vi.runAllTimers();
    expect(posted).toEqual([]);
  });
});
