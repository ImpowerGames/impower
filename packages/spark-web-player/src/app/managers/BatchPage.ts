import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { BeginReconcileMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/BeginReconcileMessage";
import { CreateElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/CreateElementMessage";
import { DestroyElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/DestroyElementMessage";
import { MoveElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/MoveElementMessage";
import { UpdateElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/UpdateElementMessage";

type Identified = Element & { __sdId?: string };

export interface BatchPageHost {
  overlay: HTMLElement;
  element(id: string): HTMLElement | undefined;
  cursors: ReadonlyMap<Element, Element>;
}

export const findTargets = (root: Element, target: string): HTMLElement[] => {
  const [name, instance] = target.split("#");
  if (!name) {
    return [];
  }
  const selector = name
    .split(" ")
    .filter(Boolean)
    .map((part) => `.${CSS.escape(part)}`)
    .join("");
  if (!selector) {
    return [];
  }
  const classed = Array.from(root.querySelectorAll(selector)) as HTMLElement[];
  const named = classed.filter((el) => el.className === name);
  const matches = named.length > 0 ? named : classed;
  if (instance) {
    const index = Number(instance);
    const el = Number.isInteger(index) && index >= 0 ? matches[index] : undefined;
    return el ? [el] : [];
  }
  return matches;
};

const reshapes = (op: IMessage): boolean => {
  const msg = op as RequestMessage;
  if (UpdateElementMessage.type.isRequest(msg)) {
    return msg.params.attributes != null && "class" in msg.params.attributes;
  }
  return (
    CreateElementMessage.type.isRequest(msg) ||
    DestroyElementMessage.type.isRequest(msg) ||
    MoveElementMessage.type.isRequest(msg) ||
    BeginReconcileMessage.type.isNotification(op as NotificationMessage)
  );
};

export class BatchPage {
  protected pending: IMessage[] = [];

  protected copy?: { root: HTMLElement; ids: Map<string, HTMLElement>; gone: Set<string>; cursors: Map<Element, Element> };

  constructor(
    protected host: BatchPageHost,
    protected inert: () => Document,
  ) {}

  apply(op: IMessage): void {
    if (reshapes(op)) {
      this.pending.push(op);
    }
  }

  get root(): HTMLElement {
    return this.settled()?.root ?? this.host.overlay;
  }

  byId(id: string | null | undefined): HTMLElement | undefined {
    const copy = this.settled();
    if (!copy) {
      return id ? this.host.element(id) : this.host.overlay;
    }
    return this.lookup(copy, id);
  }

  targets(target: string, elements?: readonly string[]): HTMLElement[] {
    const root = this.root;
    if (!elements) {
      return findTargets(root, target);
    }
    return elements.map((id) => this.byId(id)).filter((el): el is HTMLElement => el != null && el !== root);
  }

  protected settled() {
    if (this.pending.length === 0) {
      return this.copy;
    }
    const copy = (this.copy ??= this.copied());
    const ops = this.pending;
    this.pending = [];
    for (const op of ops) {
      this.replay(copy, op);
    }
    return copy;
  }

  protected copied() {
    const ids = new Map<string, HTMLElement>();
    const originals = new Map<Element, HTMLElement>();
    const root = this.skeleton(this.host.overlay, ids, originals);
    const cursors = new Map<Element, Element>();
    for (const [parent, cursor] of this.host.cursors) {
      const from = originals.get(parent);
      const at = originals.get(cursor);
      if (from && at) {
        cursors.set(from, at);
      }
    }
    return { root, ids, gone: new Set<string>(), cursors };
  }

  protected skeleton(real: Element, ids: Map<string, HTMLElement>, originals?: Map<Element, HTMLElement>): HTMLElement {
    const doc = this.inert();
    const make = (from: Element): HTMLElement => {
      const el = doc.createElement(from.tagName) as HTMLElement & Identified;
      const className = from.getAttribute("class");
      if (className != null) {
        el.setAttribute("class", className);
      }
      const id = (from as Identified).__sdId;
      if (id) {
        el.__sdId = id;
        ids.set(id, el);
      }
      originals?.set(from, el);
      for (const child of Array.from(from.children)) {
        el.appendChild(make(child));
      }
      return el;
    };
    return make(real);
  }

  protected replay(copy: NonNullable<BatchPage["copy"]>, op: IMessage): void {
    const msg = op as RequestMessage;
    const find = (id: string | null | undefined) => this.lookup(copy, id);
    const remove = (el: HTMLElement) => {
      for (const node of [el, ...Array.from(el.querySelectorAll("*"))]) {
        const id = (node as Identified).__sdId;
        if (id) {
          copy.ids.delete(id);
          copy.gone.add(id);
        }
      }
      el.remove();
    };
    if (BeginReconcileMessage.type.isNotification(op as NotificationMessage)) {
      if (!(op as NotificationMessage<string, { content?: boolean }>).params?.content) {
        copy.cursors.clear();
      }
      return;
    }
    if (CreateElementMessage.type.isRequest(msg)) {
      const params = msg.params;
      const id = params.element;
      let el: (HTMLElement & Identified) | undefined;
      if (id) {
        const existing = find(id);
        if (existing && existing !== copy.root && existing.tagName.toLowerCase() === params.type.toLowerCase()) {
          el = existing;
        } else if (existing && existing !== copy.root) {
          remove(existing);
        }
      }
      if (!el) {
        el = this.inert().createElement(params.type) as HTMLElement & Identified;
      }
      if (id) {
        el.__sdId = id;
        copy.ids.set(id, el);
        copy.gone.delete(id);
      }
      el.className = params.name || "";
      const className = params.attributes?.["class"];
      if (className === null) {
        el.removeAttribute("class");
      } else if (typeof className === "string") {
        el.setAttribute("class", className);
      }
      const parent = find(params.parent);
      if (parent) {
        if (params.before) {
          const before = find(params.before);
          parent.insertBefore(el, before?.parentElement === parent ? before : null);
        } else {
          const cursor = copy.cursors.get(parent);
          parent.insertBefore(el, cursor?.parentElement === parent ? cursor.nextSibling : parent.firstChild);
        }
        copy.cursors.set(parent, el);
      }
      return;
    }
    if (DestroyElementMessage.type.isRequest(msg)) {
      const el = find(msg.params.element);
      if (el && el !== copy.root) {
        remove(el);
      }
      return;
    }
    if (MoveElementMessage.type.isRequest(msg)) {
      const el = find(msg.params.element);
      const parent = el?.parentElement;
      if (el && parent && el !== copy.root) {
        const before = msg.params.before ? find(msg.params.before) : undefined;
        parent.insertBefore(el, before?.parentElement === parent ? before : null);
      }
      return;
    }
    if (UpdateElementMessage.type.isRequest(msg)) {
      const el = find(msg.params.element);
      const className = msg.params.attributes?.["class"];
      if (!el || el === copy.root || className === undefined) {
        return;
      }
      if (className === null) {
        el.removeAttribute("class");
      } else {
        el.setAttribute("class", className);
      }
    }
  }

  protected lookup(copy: NonNullable<BatchPage["copy"]>, id: string | null | undefined): HTMLElement | undefined {
    if (!id) {
      return copy.root;
    }
    const known = copy.ids.get(id);
    if (known || copy.gone.has(id)) {
      return known;
    }
    const real = this.host.element(id);
    return real && !this.host.overlay.contains(real) ? this.skeleton(real, copy.ids) : undefined;
  }
}
