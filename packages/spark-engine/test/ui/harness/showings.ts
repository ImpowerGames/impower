import { expect, vi } from "vitest";
import type { LayoutInstruction } from "../../../src/game/core/types/Instruction";
import { clickToContinue, typed } from "./reactiveDrivers";
import { createHarness, flushMicrotasks } from "./uiTestHarness";
import { wire } from "./wireMessages";

export type Harness = ReturnType<typeof createHarness>;

export type HarnessOptions = NonNullable<Parameters<typeof createHarness>[2]>;

export const ui = (h: Harness): any => h.game.module.ui;

export const open = (name: string, ...to: string[]): LayoutInstruction => ({
  control: "open",
  name,
  ...(to.length > 0 ? { to } : {}),
});

export const close = (name: string): LayoutInstruction => ({ control: "close", name });

export const keys = (h: Harness): string[] =>
  [...ui(h)._mountedLayouts.keys()].filter((key) => key !== "main" && !key.startsWith("textbox")).sort();

export const frames = (h: Harness): string[] => ui(h)._mountedLayouts.frames().map(({ name }: any) => name);

export const elementOf = (h: Harness, key: string): any => ui(h)._mountedLayouts.get(key)?.element;

export const lines = (h: Harness, key: string): string[] =>
  (ui(h).state.streams?.[key]?.entries ?? []).map((entry: any) => entry.text.dialogue.map(({ text }: any) => text).join(""));

export const hidden = (h: Harness, element: any): boolean => {
  let visibility: unknown;
  for (const { method, params } of wire(h.messages) as any[]) {
    if (params?.element !== element.id) {
      continue;
    }
    if (method === "ui/create") {
      visibility = params.style?.visibility;
    } else if (method === "ui/update" && "visibility" in (params.style ?? {})) {
      visibility = params.style.visibility;
    }
  }
  return visibility === "hidden";
};

export const connected = async (source: string, options: HarnessOptions = {}): Promise<Harness> => {
  const h = createHarness(source, 0, { reactive: true, autoOpenAll: false, ...options });
  await h.ready;
  expect(h.errors).toEqual([]);
  return h;
};

export const start = async (source: string, options: HarnessOptions = {}): Promise<Harness> => {
  const h = await connected(source, options);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await flushMicrotasks(20);
  await typed(h);
  return h;
};

export const next = async (h: Harness): Promise<void> => {
  await clickToContinue(h);
  await typed(h);
};

export const scene = (...text: string[]): string => `scene start
${text.map((line) => `  ${line}`).join("\n")}
end
`;

export const waitingFor = (h: Harness, ...names: string[]) => {
  const ready = new Map<string, () => void>();
  const fonts = new Map(names.map((name) => [name, new Promise<void>((resolve) => ready.set(name, resolve))]));
  vi.spyOn(h.game.module.assets!, "prepareLayout").mockImplementation((name) => fonts.get(name));
  return async (name: string) => {
    ready.get(name)!();
    await flushMicrotasks(20);
  };
};
