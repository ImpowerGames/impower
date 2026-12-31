import { mayResizeBox, namesTransition } from "../../../core/utils/boxSizeStyles";
import { presenceLooks, type PresenceLooks, type PresenceScope } from "../../../core/utils/presenceStyleBlocks";
import type { Element } from "../classes/helpers/Element";
import type { PresencePort } from "./PresencePort";

const namesLayout = (value: string): boolean =>
  /(^|[\s,])layout([\s,]|$)/.test(value);

export class PresenceStyles {
  protected _inlineLayout = false;

  protected _inlineResize = false;

  protected readonly _roots = new WeakMap<Element, PresenceScope>();

  constructor(protected readonly _port: Pick<PresencePort, "context" | "mountedScopes" | "program">) {}

  reset(): void {
    this._inlineLayout = false;
    this._inlineResize = false;
  }

  noteRoot(element: Element, scope: PresenceScope): void {
    this._roots.set(element, scope);
  }

  isRoot(element: Element): boolean {
    return this._roots.has(element);
  }

  noteInline(style: Record<string, unknown> | null | undefined): void {
    if (!style) {
      return;
    }
    const named = namesTransition(style);
    for (const [key, value] of Object.entries(style)) {
      this._inlineResize ||= mayResizeBox(key, value, named);
      if (
        key.includes("transition") &&
        typeof value === "string" &&
        namesLayout(value)
      ) {
        this._inlineLayout = true;
      }
    }
  }

  mayResize(elements: readonly Element[]): boolean {
    return this._inlineResize || this.looksAround(elements, "resize");
  }

  looksAround(elements: readonly Element[], look: "resize" | "arrivalResize"): boolean {
    return elements.some((element) => this.rootsAround(element).some((root) => this.looksOf(this._roots.get(root)!)[look]));
  }

  rootsAround(element: Element | null): Element[] {
    return element ? [...(this.isRoot(element) ? [element] : []), ...this.rootsAround(element.parent)] : [];
  }

  transitionsLayout(): boolean {
    return this._inlineLayout || this._port.mountedScopes().some((scope) => this.looksOf(scope).layout);
  }

  looksOf(scope: PresenceScope): PresenceLooks {
    return presenceLooks(this._port.program()?.sparkle, this._port.context()?.style as Record<string, unknown> | undefined, scope);
  }

  rootOf(element: Element): Element | undefined {
    let node: Element | null = element;
    while (node && !this._roots.has(node)) {
      node = node.parent;
    }
    return node ?? undefined;
  }

  scopeOf(element: Element): PresenceScope {
    const root = this.rootOf(element);
    return (root && this._roots.get(root)) ?? {};
  }
}
