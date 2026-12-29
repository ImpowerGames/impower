import { layoutCasts, layoutStreams, STREAM_ATTRIBUTE, STREAM_STACK_ATTRIBUTE } from "@impower/sparkdown/src/compiler/syntax";
import type { SparkProgram, StreamNode } from "@impower/sparkdown/src/compiler/types";
import type { Element } from "../classes/helpers/Element";
import type { MountedLayouts } from "../navigation/MountedLayouts";
import type { MountedCast, MountedStream, ReactiveScope } from "../reactive/reactiveRegions";
import type { SparkleDomRenderer } from "../reactive/SparkleDomRenderer";
import type { ElementTree } from "../tree/ElementTree";
import type { ScreenElements } from "../tree/ScreenElements";
import type { LiveStreamSettings } from "../utils/liveStreamSettings";
import { streamKey } from "../utils/streamTemplate";
import type { CastChannel } from "./CastChannel";
import type { StreamChannel } from "./StreamChannel";

export interface TemplatedMountParts {
  readonly dom: Pick<SparkleDomRenderer<ReactiveScope>, "mountElement">;
  readonly elements: Pick<ScreenElements, "updateElement">;
  readonly tree: Pick<ElementTree, "noteCast" | "noteStream">;
  readonly layouts: Pick<MountedLayouts, "around">;
  readonly settings: Pick<LiveStreamSettings, "restacks" | "stackAtMount">;
  readonly streams: Pick<StreamChannel, "mounted">;
  readonly casts: Pick<CastChannel, "mounted">;
}

export interface TemplatedMountPort {
  sparkle(): SparkProgram["sparkle"];
}

export class TemplatedMounts {
  constructor(
    protected readonly _parts: TemplatedMountParts,
    protected readonly _port: TemplatedMountPort,
  ) {}

  mountStream(parent: Element, node: StreamNode, scope: ReactiveScope, before: Element | null): Element {
    const { dom, elements, tree, settings, streams } = this._parts;
    const follow = { "data-follow": "end" };
    const el = dom.mountElement(parent, node, scope, before);
    elements.updateElement(el, { attributes: { ...follow, [STREAM_ATTRIBUTE]: "" } });
    tree.noteStream(el);
    if (parent.parent) {
      elements.updateElement(parent, { attributes: follow });
    }
    const templated = this.templatedKeyOf(parent, node, layoutStreams);
    if (templated) {
      const { key, layout, index } = templated;
      const at = { layout, index };
      const bottom = settings.stackAtMount(node, at, scope.env) === "bottom";
      if (bottom || settings.restacks(node)) {
        elements.updateElement(el, { attributes: { [STREAM_STACK_ATTRIBUTE]: bottom ? "bottom" : null } });
      }
      const mounted: MountedStream = {
        key,
        at,
        element: el,
        node,
        scope,
        entries: [],
        rendered: [],
        bottom,
      };
      scope.streams.push(mounted);
      streams.mounted(mounted);
    }
    return el;
  }

  mountCast(parent: Element, node: StreamNode, scope: ReactiveScope, before: Element | null): Element {
    const { dom, tree, casts } = this._parts;
    const el = dom.mountElement(parent, node, scope, before);
    tree.noteCast(el);
    const key = this.templatedKeyOf(parent, node, layoutCasts)?.key;
    if (key) {
      const mounted: MountedCast = { key, element: el, node, scope, views: new Map() };
      scope.casts.push(mounted);
      casts.mounted(mounted);
    }
    return el;
  }

  protected templatedKeyOf(
    parent: Element,
    node: StreamNode,
    find: typeof layoutStreams,
  ): { key: string; layout: string; index: number } | undefined {
    const showing = this._parts.layouts.around(parent);
    if (!showing) {
      return undefined;
    }
    const { key: layout, name } = showing;
    const index = find(this._port.sparkle(), name).indexOf(node);
    return index >= 0 ? { key: streamKey(layout, index), layout, index } : undefined;
  }
}
