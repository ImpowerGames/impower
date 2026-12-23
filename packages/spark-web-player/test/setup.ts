import { options } from "preact";
import { afterAll } from "vitest";

const pendingEffectTimers = new Set<ReturnType<typeof setTimeout>>();

options.requestAnimationFrame = (callback) => {
  const id = setTimeout(() => {
    pendingEffectTimers.delete(id);
    callback();
  }, 0);
  pendingEffectTimers.add(id);
};

afterAll(() => {
  for (const id of pendingEffectTimers) {
    clearTimeout(id);
  }
  pendingEffectTimers.clear();
});
