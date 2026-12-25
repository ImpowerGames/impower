import { Port1MessageConnection } from "@impower/jsonrpc/src/browser/classes/Port1MessageConnection";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { waitingMessages } from "../../src/typecheck/waitingMessages";
import { installWatchedWorker, ORDER_CASES, orderOf } from "./workerOrder";

const LIMIT = 240_000;

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a type check and the messages around it, in Node (I-4240)", () => {
  it.each(ORDER_CASES)("$name", async ({ order, ...asked }) => {
    const { port1, port2 } = new MessageChannel();
    try {
      installWatchedWorker(new Port1MessageConnection(port2));
      port2.start();
      const found = await orderOf(asked, "before the compile begins", port1, (receive) => {
        port1.onmessage = ({ data }) => receive(data);
      });
      expect(found).toEqual(order);
    } finally {
      port1.close();
      port2.close();
    }
  }, LIMIT);

  it("waits for no timer", async () => {
    const timer = vi.spyOn(globalThis, "setTimeout");
    const { port1, port2 } = new MessageChannel();
    try {
      installWatchedWorker(new Port1MessageConnection(port2));
      port2.start();
      const found = await orderOf({ mode: "strict", then: "nothing" }, "before the compile begins", port1, (receive) => {
        port1.onmessage = ({ data }) => receive(data);
      });
      expect(found).toEqual(["compiled 1", "work", "checked 1"]);
      expect(timer).not.toHaveBeenCalled();
    } finally {
      port1.close();
      port2.close();
    }
  }, LIMIT);

  it("hears every waiting message from a host that hands over one in a task", async () => {
    let received = 0;
    const deliver = () => {
      if (++received < 5) setImmediate(deliver);
    };
    setImmediate(deliver);
    await waitingMessages(() => received);
    expect(received).toBe(5);
  });
});
