import type { ElementNode, ForNode, SparkProgram, StreamNode } from "@impower/sparkdown/src/compiler/types";
import type { Element } from "../classes/helpers/Element";
import type { ElementState } from "../types/ElementState";
import type { PlaceLink } from "../utils/liveClears";
import type { CastEntryView, MountedCast, ReactiveScope } from "./reactiveRegions";
import type { ReactiveEnv } from "./storyValues";

export interface ReactiveTreePort {
  program(): SparkProgram | undefined;
  nodePath(node: ElementNode): string | undefined;
  loopPasses(node: ForNode, env: ReactiveEnv, entries: readonly [unknown, unknown][]): string[];
  slotPlace(outer: PlaceLink | undefined, within: PlaceLink | undefined): PlaceLink | undefined;
  mountStream(parent: Element, node: StreamNode, scope: ReactiveScope, before: Element | null): Element;
  mountCast(parent: Element, node: StreamNode, scope: ReactiveScope, before: Element | null): Element;
  updateElement(element: Element, state: ElementState): void;
  updateImage(element: Element, image: unknown): void;
  moveElement(element: Element, before: Element | null): void;
  destroyElement(element: Element): void;
  rewriteCast(cast: MountedCast, id: number, view: CastEntryView): void;
  rewriteRemounted(roots: Element[]): void;
}
