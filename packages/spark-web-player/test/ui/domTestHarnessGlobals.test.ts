import { describe, expect, test } from "vitest";
import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import {
  captureGlobalsSnapshot,
  findLeakedGlobals,
  restoreGlobalsSnapshot,
} from "../setupGlobalsGuard";
import { createDOMHarness, installJSDOM } from "./domTestHarness";

const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
const originalHTMLElement = globalThis.HTMLElement;
const originalElement = globalThis.Element;
const originalNode = globalThis.Node;

describe("domTestHarness globalThis cleanup", () => {
  test("createDOMHarness runs without manual cleanup", async () => {
    const h = createDOMHarness(
      `replace layout main {
  text "hi"
}
`,
      0,
      { autoOpenAll: true },
    );
    await h.ready;
    expect(h.overlay.ownerDocument === originalDocument).toBe(false);
  });

  test("subsequent test sees the original jsdom realm and can dispatch CustomEvent on a host element", () => {
    const host = document.createElement("div");
    const received: unknown[] = [];
    host.addEventListener("jsonrpc", (event) => {
      received.push((event as CustomEvent).detail);
    });
    sendProtocolMessage({ jsonrpc: "2.0", method: "test/ping" } as any, host);
    expect(received).toHaveLength(1);

    expect(globalThis.window === originalWindow).toBe(true);
    expect(globalThis.document === originalDocument).toBe(true);
    expect(globalThis.HTMLElement === originalHTMLElement).toBe(true);
    expect(globalThis.Element === originalElement).toBe(true);
    expect(globalThis.Node === originalNode).toBe(true);
  });

  test("repeated installJSDOM calls without explicit restore clean up after the test", () => {
    const first = installJSDOM();
    const second = installJSDOM();
    expect(globalThis.window === second.win).toBe(true);
    expect(first.win === second.win).toBe(false);
  });

  test("globals are restored after repeated installJSDOM calls", () => {
    const host = document.createElement("div");
    sendProtocolMessage({ jsonrpc: "2.0", method: "test/ping" } as any, host);
    expect(globalThis.window === originalWindow).toBe(true);
    expect(globalThis.document === originalDocument).toBe(true);
  });

  test("the page's manager is disposed once, while the page's globals are still there", async () => {
    const h = createDOMHarness(`replace layout main {
  text "hi"
}
`);
    await h.ready;
    const pages: unknown[] = [];
    const disposed = h.ui.onDispose.bind(h.ui);
    h.ui.onDispose = () => {
      pages.push(globalThis.document);
      disposed();
    };
    h.dispose();
    h.dispose();
    expect(pages.map((page) => page === h.overlay.ownerDocument)).toEqual([true]);
    expect(globalThis.document === originalDocument).toBe(true);
  });

  test("nested and out-of-order restore calls preserve the active frame and restore the baseline", () => {
    const first = installJSDOM();
    const second = installJSDOM();
    expect(globalThis.window === second.win).toBe(true);

    first.restore();
    expect(globalThis.window === second.win).toBe(true);

    second.restore();
    expect(globalThis.window === originalWindow).toBe(true);
    expect(globalThis.document === originalDocument).toBe(true);

    second.restore();
    expect(globalThis.window === originalWindow).toBe(true);
  });

  test("createDOMHarness.dispose restores globals immediately", async () => {
    const h = createDOMHarness(
      `replace layout main {
  text "hi"
}
`,
      0,
      { autoOpenAll: true },
    );
    await h.ready;
    expect(globalThis.document === originalDocument).toBe(false);
    h.dispose();
    expect(globalThis.window === originalWindow).toBe(true);
    expect(globalThis.document === originalDocument).toBe(true);
  });

  test("globals guard detects and restores leaked globals", () => {
    const target: Record<string, unknown> = {
      window: originalWindow,
      document: originalDocument,
    };
    const snapshot = captureGlobalsSnapshot(target);
    target["window"] = { foreign: true };
    target["CSS"] = { escape: (s: string) => s };

    const leaked = findLeakedGlobals(snapshot, target);
    expect(leaked).toContain("window");
    expect(leaked).toContain("CSS");

    restoreGlobalsSnapshot(snapshot, leaked, target);
    expect(target["window"] === originalWindow).toBe(true);
    expect("CSS" in target).toBe(false);
    expect(findLeakedGlobals(snapshot, target)).toEqual([]);
  });
});
