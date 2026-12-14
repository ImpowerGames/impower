import { h, render } from "preact";
import { useEffect } from "preact/hooks";
import { describe, expect, test } from "vitest";

function WithEffect() {
  useEffect(() => {}, []);
  return h("div", null, "ok");
}

describe("Preact effect timer teardown (#2836)", () => {
  test("does not call cancelAnimationFrame after jsdom teardown when an unmounted component had a pending effect", async () => {
    const container = document.createElement("div");
    document.body.append(container);

    render(h(WithEffect, null), container);
    render(null, container);
    container.remove();

    const savedCancelAnimationFrame = globalThis.cancelAnimationFrame;
    const uncaught: unknown[] = [];
    const onUncaught = (err: unknown) => {
      uncaught.push(err);
    };
    process.on("uncaughtException", onUncaught);

    try {
      delete (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame;
      await new Promise((resolve) => setTimeout(resolve, 60));
    } finally {
      process.off("uncaughtException", onUncaught);
      globalThis.cancelAnimationFrame = savedCancelAnimationFrame;
    }

    expect(uncaught).toEqual([]);
  });
});
