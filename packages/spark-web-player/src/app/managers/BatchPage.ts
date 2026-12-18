import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import { BeginReconcileMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/BeginReconcileMessage";
import { CreateElementMessage, type CreateElementParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/CreateElementMessage";
import { DestroyElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/DestroyElementMessage";
import { MoveElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/MoveElementMessage";
import { ObserveElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/ObserveElementMessage";
import { SetThemeMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/SetThemeMessage";
import { SweepReconcileMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/SweepReconcileMessage";
import { UpdateElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/UpdateElementMessage";

type Identified = Element & { __sdId?: string; __sdCreate?: string; __sdAttrs?: string[] };

export interface BatchPageHost {
  overlay: HTMLElement;
  element(id: string): HTMLElement | undefined;
  cursors: ReadonlyMap<Element, Element>;
  stale: ReadonlySet<string>;
  passBegun: boolean;
  themeKey: string;
  themeKeyOf(variables: readonly string[]): string;
  signature(themeKey: string, params: CreateElementParams): string;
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
    SetThemeMessage.type.isRequest(msg) ||
    BeginReconcileMessage.type.isNotification(op as NotificationMessage) ||
    SweepReconcileMessage.type.isNotification(op as NotificationMessage)
  );
};

export class BatchPage {
  protected pending: IMessage[] = [];

  protected reconciling: boolean;

  protected copy?: {
    root: HTMLElement;
    ids: Map<string, HTMLElement>;
    gone: Set<string>;
    cursors: Map<Element, Element | null>;
    stale: Set<string>;
    passBegun: boolean;
    themeKey: string;
  };

  constructor(
    protected host: BatchPageHost,
    protected inert: () => Document,
  ) {
    this.reconciling = host.passBegun;
  }

  apply(op: IMessage): void {
    const note = op as NotificationMessage;
    if (BeginReconcileMessage.type.isNotification(note)) {
      this.reconciling = true;
      this.pending.push(op);
      return;
    }
    if (SweepReconcileMessage.type.isNotification(note)) {
      if (this.reconciling) {
        this.reconciling = false;
        this.pending.push(op);
      }
      return;
    }
    if (
      reshapes(op) ||
      (this.reconciling &&
        (UpdateElementMessage.type.isRequest(op as RequestMessage) ||
          ObserveElementMessage.type.isNotification(note)))
    ) {
      this.pending.push(op);
    }
  }

  sweep(): void {
    if (this.reconciling) {
      this.reconciling = false;
      this.pending.push(SweepReconcileMessage.type.notification({}));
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
    const cursors = new Map<Element, Element | null>();
    for (const [parent, cursor] of this.host.cursors) {
      const from = originals.get(parent);
      if (from) {
        cursors.set(from, originals.get(cursor) ?? null);
      }
    }
    return {
      root,
      ids,
      gone: new Set<string>(),
      cursors,
      stale: new Set(this.host.stale),
      passBegun: this.host.passBegun,
      themeKey: this.host.themeKey,
    };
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
      el.__sdCreate = (from as Identified).__sdCreate;
      const attrs = (from as Identified).__sdAttrs;
      if (attrs) {
        el.__sdAttrs = [...attrs];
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
    const note = op as NotificationMessage;
    const find = (id: string | null | undefined) => this.lookup(copy, id);
    const remove = (el: HTMLElement) => {
      for (const node of [el, ...Array.from(el.querySelectorAll("*"))]) {
        const id = (node as Identified).__sdId;
        if (id) {
          copy.ids.delete(id);
          copy.gone.add(id);
          copy.stale.delete(id);
        }
      }
      el.remove();
    };
    if (SetThemeMessage.type.isRequest(msg)) {
      copy.themeKey = this.host.themeKeyOf(msg.params.variables);
      return;
    }
    if (BeginReconcileMessage.type.isNotification(note)) {
      copy.stale.clear();
      copy.passBegun = true;
      if (!(note as NotificationMessage<string, { content?: boolean }>).params?.content) {
        copy.cursors.clear();
        for (const [id, el] of copy.ids) {
          if (el !== copy.root && copy.root.contains(el)) {
            copy.stale.add(id);
          }
        }
      }
      return;
    }
    if (SweepReconcileMessage.type.isNotification(note)) {
      if (copy.passBegun) {
        copy.passBegun = false;
        for (const id of [...copy.stale]) {
          const el = find(id);
          if (el && el !== copy.root) {
            remove(el);
          }
        }
        copy.stale.clear();
      }
      return;
    }
    if (ObserveElementMessage.type.isNotification(note)) {
      if (find(note.params.element)) {
        copy.stale.delete(note.params.element);
      }
      return;
    }
    if (CreateElementMessage.type.isRequest(msg)) {
      const params = msg.params;
      const id = params.element;
      let el: (HTMLElement & Identified) | undefined;
      const signature = this.host.signature(copy.themeKey, params);
      if (id) {
        const existing = find(id);
        if (existing && existing !== copy.root && existing.tagName.toLowerCase() === params.type.toLowerCase()) {
          el = existing;
        } else if (existing && existing !== copy.root) {
          remove(existing);
        }
      }
      const reused = !!el;
      if (!el) {
        el = this.inert().createElement(params.type) as HTMLElement & Identified;
      }
      if (id) {
        el.__sdId = id;
        copy.ids.set(id, el);
        copy.gone.delete(id);
        copy.stale.delete(id);
      }
      if (!reused || el.__sdCreate !== signature) {
        el.className = params.name || "";
        const hasClass = params.attributes != null && "class" in params.attributes;
        if (reused && el.__sdAttrs?.includes("class") && !hasClass) {
          el.removeAttribute("class");
        }
        if (hasClass) {
          const className = params.attributes!["class"];
          if (className == null) {
            el.removeAttribute("class");
          } else {
            el.setAttribute("class", className);
          }
        }
        el.__sdAttrs = params.attributes ? Object.keys(params.attributes) : [];
        el.__sdCreate = signature;
      }
      const parent = find(params.parent);
      if (parent) {
        if (params.before) {
          const before = find(params.before);
          parent.insertBefore(el, before?.parentElement === parent ? before : null);
        } else {
          const hasCursor = copy.cursors.has(parent);
          const cursor = copy.cursors.get(parent);
          const ref = hasCursor ? (cursor?.parentElement === parent ? cursor.nextSibling : null) : parent.firstChild;
          parent.insertBefore(el, ref);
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
      copy.stale.delete(msg.params.element);
      const el = find(msg.params.element);
      const parent = el?.parentElement;
      if (el && parent && el !== copy.root) {
        const before = msg.params.before ? find(msg.params.before) : undefined;
        parent.insertBefore(el, before?.parentElement === parent ? before : null);
      }
      return;
    }
    if (UpdateElementMessage.type.isRequest(msg)) {
      copy.stale.delete(msg.params.element);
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
