import { registerHooks } from "node:module";

const VARIABLE = "IMPOWER_TEST_SLOT_ROOT";
const MACHINE_ROOT = /export const machineSlotRoot = [^;]+;/;

export const scratchSlots = (slotRoot, tempRoot, source = process.env) => ({
  NODE_OPTIONS: `${source.NODE_OPTIONS ?? ""} --import=${import.meta.url}`.trim(),
  [VARIABLE]: slotRoot,
  IMPOWER_SYSTEM_TMPDIR: tempRoot,
  IMPOWER_CLEAN_SUITE_ROOT: `${slotRoot}-suite`,
});

const slotRoot = process.env[VARIABLE];
if (slotRoot) {
  registerHooks({
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context);
      if (!url.endsWith("/scripts/reviewer-slots.mjs")) return loaded;
      const source = String(Buffer.from(loaded.source));
      if (!MACHINE_ROOT.test(source)) throw new Error("scripts/reviewer-slots.mjs no longer declares machineSlotRoot as this fixture expects");
      return { ...loaded, source: source.replace(MACHINE_ROOT, () => `export const machineSlotRoot = ${JSON.stringify(slotRoot)};`) };
    },
  });
}
