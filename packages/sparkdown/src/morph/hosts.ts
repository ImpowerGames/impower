import { decodeSVGSource } from "../attributes";
import { hashText } from "./hash";
import { layeredMorphArtwork } from "./layered";
import { own } from "./own";
import { parseMorphRecipe } from "./recipe";
import type { MorphBakeService, MorphHandle, MorphLoad } from "./service";
import { MORPH_BAKE_FORMAT, type MorphArtifact, type MorphProgramChannel, type MorphRecipe, type MorphRef } from "./types";

export interface MorphHost {
  resolve(ref: MorphRef, options?: { signal?: AbortSignal }): Promise<MorphHandle>;
}

export type MorphSourceReader = (
  ref: MorphRef,
  signal: AbortSignal,
) => Promise<{ text: string; uri?: string } | undefined>;

type Context = { [type: string]: { [name: string]: any } };

export const layeredMorphSource = (context: () => Context | undefined): MorphSourceReader => async (ref) => {
  const current = context();
  const artwork = layeredMorphArtwork(current, own(current?.["layered_image"], ref.image));
  return artwork ? { text: artwork.text, ...(artwork.uri === undefined ? {} : { uri: artwork.uri }) } : undefined;
};

export const inlineMorphSource = (context: () => Context | undefined): MorphSourceReader => async (ref, signal) => {
  const image = ref.layered ? undefined : own(context()?.["image"], ref.image);
  if (!image) return layeredMorphSource(context)(ref, signal);
  const data = image?.data;
  if (typeof data !== "string" || !data) return undefined;
  return { text: decodeSVGSource(data), ...(typeof image.uri === "string" ? { uri: image.uri } : {}) };
};

export const fetchedMorphSource = (
  context: () => Context | undefined,
  fetcher: (url: string, init: { signal: AbortSignal }) => Promise<Response> = (url, init) => fetch(url, init),
): MorphSourceReader => async (ref, signal) => {
  if (ref.layered) return layeredMorphSource(context)(ref, signal);
  const image = own(context()?.["image"], ref.image);
  const src = image?.src;
  if (typeof src !== "string" || !src) return undefined;
  const response = await fetcher(src, { signal });
  if (!response.ok) return undefined;
  return { text: await response.text(), ...(typeof image.uri === "string" ? { uri: image.uri } : {}) };
};

export function isMorphArtifact(value: unknown): value is MorphArtifact {
  if (!value || typeof value !== "object") return false;
  const a = value as Partial<MorphArtifact>;
  return (
    a.format === MORPH_BAKE_FORMAT &&
    typeof a.key === "string" &&
    (a.status === "live" || a.status === "static") &&
    typeof a.rest === "string" &&
    Array.isArray(a.parts) &&
    Array.isArray(a.segments)
  );
}

export interface MorphHostOptions {
  service: MorphBakeService;
  channel: () => MorphProgramChannel | undefined;
  readSource?: MorphSourceReader;
  fetch?: (url: string, init: { signal: AbortSignal }) => Promise<Response>;
}

const recipeCache = new Map<string, MorphRecipe | undefined>();
const recipeFor = (text: string): MorphRecipe | undefined => {
  if (!recipeCache.has(text)) {
    if (recipeCache.size >= 64) recipeCache.clear();
    recipeCache.set(text, parseMorphRecipe(text));
  }
  return recipeCache.get(text);
};

export function createMorphHost(options: MorphHostOptions): MorphHost {
  const load = (ref: MorphRef) => async (signal: AbortSignal): Promise<MorphLoad> => {
    const names = ref.morphs.join(", ");
    if (ref.src && options.fetch) {
      const response = await options.fetch(ref.src, { signal });
      if (!response.ok) throw new Error(`The asset service answered ${response.status} for ${names}.`);
      const artifact: unknown = await response.json();
      if (!isMorphArtifact(artifact)) throw new Error(`The asset service's ${names} artifact is not one this player can read.`);
      return { kind: "artifact", artifact: { ...artifact, key: ref.key } };
    }
    const recipes: MorphRecipe[] = [];
    for (const name of ref.morphs) {
      const text = own(ref.recipes, name) ?? own(options.channel()?.recipes, name);
      const recipe = text === undefined ? undefined : recipeFor(text);
      if (!recipe) throw new Error(`The program has no recipe for \`${name}\`.`);
      recipes.push(recipe);
    }
    const variant = variantName(options.channel(), ref);
    return {
      kind: "bake",
      read: async (readSignal) => {
        const source = await options.readSource?.(ref, readSignal);
        if (!source) throw new Error(`The artwork for \`${ref.image}\` is not available to bake.`);
        let selection: Record<string, string>;
        try {
          selection = JSON.parse(ref.selection);
        } catch {
          selection = {};
        }
        return {
          input: {
            source: source.text,
            selection,
            recipes,
            key: ref.key,
            variant,
            ...(source.uri === undefined ? {} : { uri: source.uri }),
          },
          source: hashText(source.text),
          ...(source.uri === undefined ? {} : { uri: source.uri }),
        };
      },
    };
  };
  return {
    resolve: (ref, resolveOptions = {}) => options.service.request(ref.key, load(ref), resolveOptions),
  };
}

const variantName = (channel: MorphProgramChannel | undefined, ref: MorphRef): string => {
  const lists = [
    ...Object.entries(channel?.variants ?? {}),
    ...Object.entries(channel?.picks ?? {}).flatMap(([name, picks]) => Object.values(picks).map((refs) => [name, refs] as const)),
  ];
  return lists.find(([, refs]) => refs.some((r) => r.key === ref.key))?.[0] ?? ref.image;
};

export type MorphSlotState = "idle" | "pending" | "ready" | "failed";

export class MorphArtifactSlot {
  state: MorphSlotState = "idle";
  handle?: MorphHandle;
  error?: unknown;
  protected ref?: MorphRef;
  protected controller?: AbortController;

  constructor(
    protected host: MorphHost,
    protected onChange: (slot: MorphArtifactSlot) => void = () => {},
  ) {}

  get artifact(): MorphArtifact | undefined {
    return this.handle?.artifact;
  }

  set(ref: MorphRef | undefined) {
    if (ref?.key === this.ref?.key) return;
    this.controller?.abort();
    this.controller = undefined;
    this.handle?.release();
    this.handle = undefined;
    this.error = undefined;
    this.ref = ref;
    if (!ref) {
      this.state = "idle";
      this.onChange(this);
      return;
    }
    const controller = new AbortController();
    this.controller = controller;
    this.state = "pending";
    this.onChange(this);
    this.host.resolve(ref, { signal: controller.signal }).then(
      (handle) => {
        if (this.controller !== controller || this.ref?.key !== handle.key) {
          handle.release();
          return;
        }
        this.controller = undefined;
        this.handle = handle;
        this.state = "ready";
        this.onChange(this);
      },
      (error) => {
        if (this.controller !== controller) return;
        this.controller = undefined;
        this.error = error;
        this.state = "failed";
        this.onChange(this);
      },
    );
  }

  dispose() {
    this.set(undefined);
  }
}
