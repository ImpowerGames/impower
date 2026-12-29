import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import type { NotificationMessage } from "@impower/jsonrpc/src/common/types/NotificationMessage";
import type { RequestMessage } from "@impower/jsonrpc/src/common/types/RequestMessage";
import type { ColorScheme, ColorSchemeSetting } from "../../../../spark-engine/src/game/core/classes/messages/SetSimulatedColorSchemeMessage";
import { AnimateElementsMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/AnimateElementsMessage";
import { BeginReconcileMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/BeginReconcileMessage";
import { CreateElementMessage, type CreateElementParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/CreateElementMessage";
import { DestroyElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/DestroyElementMessage";
import { MoveElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/MoveElementMessage";
import { ObserveElementMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/ObserveElementMessage";
import { PresenceElementsMessage, type PresenceElementsParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/PresenceElementsMessage";
import { SetThemeMessage, type SetThemeParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/SetThemeMessage";
import { ShowingMessage, type ShowingParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/ShowingMessage";
import { SweepReconcileMessage } from "../../../../spark-engine/src/game/modules/ui/classes/messages/SweepReconcileMessage";
import { UpdateElementMessage, type UpdateElementParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/UpdateElementMessage";
import { COLOR_SCHEME_ATTRIBUTE } from "../../../../spark-dom/src/utils/getStyleContent";
import { LEAVING_ATTRIBUTE, REMOVED } from "../../../../sparkle-style-transformer/src/utils/leavingCondition";
import { PRESENCE_ATTRIBUTE } from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { liftsOf } from "../utils/liftsOf";
import { copyLeaving, stampLeaving, unstampLeaving } from "../utils/leavingStamp";
import { copyUpdatedStyle, noteUpdatedStyle, undoUpdatedStyle } from "../utils/updatedStyle";

type Identified = Element & { __sdId?: string; __sdCreate?: string; __sdAttrs?: string[]; __sdShowing?: Map<string, number> };

const SKIP_STYLED_ATTRS = new Set(["src", "srcset", "poster", "href"]);

const safeStyledAttrs = (attributes: Record<string, string | null>): Record<string, string | null> =>
  Object.fromEntries(Object.entries(attributes).filter(([k]) => !SKIP_STYLED_ATTRS.has(k.toLowerCase())));

export interface BatchPageHost {
  overlay: HTMLElement;
  element(id: string): HTMLElement | undefined;
  cursors: ReadonlyMap<Element, Element>;
  stale: ReadonlySet<string>;
  passBegun: boolean;
  themeKey: string;
  themeKeyOf(variables: readonly string[]): string;
  signature(themeKey: string, params: CreateElementParams): string;
  applyAttributes?: (el: Element, attributes: Record<string, string | null>) => void;
  updateStyle?: (el: HTMLElement, style: Record<string, unknown> | null | undefined) => void;
  markShowing?: (overlay: HTMLElement, params: ShowingParams) => void;
  schemeOf?: (setting: ColorSchemeSetting) => ColorScheme;
  applyScale?: (root: HTMLElement, params: SetThemeParams) => void;
  writeContent?: (el: HTMLElement, content: NonNullable<CreateElementParams["content"]>, breakpoints: Record<string, number>) => void;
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
  const classed = (Array.from(root.querySelectorAll(selector)) as HTMLElement[]).filter(
    (el) =>
      el.getAttribute(LEAVING_ATTRIBUTE) !== REMOVED && !el.parentElement?.closest(`[${LEAVING_ATTRIBUTE}]`),
  );
  const named = classed.filter((el) => el.className === name);
  const matches = named.length > 0 ? named : classed;
  if (instance) {
    const index = Number(instance);
    const el = Number.isInteger(index) && index >= 0 ? matches[index] : undefined;
    return el ? [el] : [];
  }
  return matches;
};

const isElement = (node: Node): node is Element => node.nodeType === node.ELEMENT_NODE;

const reshapes = (op: IMessage): boolean => {
  const msg = op as RequestMessage;
  if (UpdateElementMessage.type.isRequest(msg)) {
    return msg.params.attributes != null && "class" in msg.params.attributes;
  }
  return (
    CreateElementMessage.type.isRequest(msg) ||
    DestroyElementMessage.type.isRequest(msg) ||
    MoveElementMessage.type.isRequest(msg) ||
    PresenceElementsMessage.type.isRequest(msg) ||
    liftsOf(op).length > 0 ||
    SetThemeMessage.type.isRequest(msg) ||
    BeginReconcileMessage.type.isNotification(op as NotificationMessage) ||
    SweepReconcileMessage.type.isNotification(op as NotificationMessage)
  );
};

const endsPresence = (msg: RequestMessage): msg is RequestMessage<string, UpdateElementParams> =>
  UpdateElementMessage.type.isRequest(msg) && msg.params.attributes != null && PRESENCE_ATTRIBUTE in msg.params.attributes;

export class BatchPage {
  protected pending: IMessage[] = [];

  protected lifted = new Set<HTMLElement>();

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
    protected styled = false,
    protected lettered = false,
  ) {
    this.reconciling = host.passBegun;
  }

  protected doc(): Document {
    return this.styled ? this.host.overlay.ownerDocument : this.inert();
  }

  protected writeContent(el: HTMLElement, { content, breakpoints }: Pick<CreateElementParams, "content" | "breakpoints">): void {
    if (content && (this.lettered || el.tagName === "STYLE")) {
      this.host.writeContent?.(el, content, breakpoints);
    }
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
      this.releases(op as RequestMessage) ||
      (this.styled &&
        (ShowingMessage.type.isNotification(note) || UpdateElementMessage.type.isRequest(op as RequestMessage))) ||
      (this.reconciling &&
        (UpdateElementMessage.type.isRequest(op as RequestMessage) ||
          ObserveElementMessage.type.isNotification(note)))
    ) {
      this.pending.push(op);
    }
  }

  protected releases(msg: RequestMessage): boolean {
    if (!endsPresence(msg)) {
      return false;
    }
    const real = this.host.element(msg.params.element);
    return this.copy != null || this.pending.length > 0 || real?.hasAttribute(LEAVING_ATTRIBUTE) === true;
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

  cloneRoot(): HTMLElement {
    this.copy ??= this.copied();
    return this.settled()!.root;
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
      if (PresenceElementsMessage.type.isRequest(op as RequestMessage)) {
        this.replayPresence(copy, (op as RequestMessage<string, PresenceElementsParams>).params.effects);
      } else if (AnimateElementsMessage.type.isRequest(op as RequestMessage)) {
        this.replayPresence(copy, liftsOf(op).map(({ element, removed }) => ({ element, presence: "hide", lifts: true, removed })));
      } else {
        this.replay(copy, op);
      }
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
    const doc = this.doc();
    const make = (from: Element): HTMLElement => {
      const tag = this.styled && from.tagName.toUpperCase() === "IFRAME" ? "div" : from.tagName;
      const el = doc.createElement(tag) as HTMLElement & Identified;
      if (this.styled) {
        for (const attr of Array.from(from.attributes)) {
          if (!SKIP_STYLED_ATTRS.has(attr.name.toLowerCase())) {
            el.setAttribute(attr.name, attr.value);
          }
        }
        const showing = (from as Identified).__sdShowing;
        if (showing) {
          el.__sdShowing = new Map(showing);
        }
        copyUpdatedStyle(from as HTMLElement, el);
      } else {
        const className = from.getAttribute("class");
        if (className != null) {
          el.setAttribute("class", className);
        }
        copyLeaving(from, el);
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
      for (const child of Array.from(this.lettered ? from.childNodes : from.children)) {
        if (child.nodeType === child.TEXT_NODE) {
          el.append(child.cloneNode());
          continue;
        }
        if (!isElement(child) || (this.styled && (child.tagName === "STYLE" || child.tagName === "SCRIPT"))) {
          continue;
        }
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
    if (this.styled && ShowingMessage.type.isNotification(note)) {
      this.host.markShowing?.(copy.root, note.params);
      return;
    }
    if (SetThemeMessage.type.isRequest(msg)) {
      copy.themeKey = this.host.themeKeyOf(msg.params.variables);
      if (this.styled) {
        const scheme = this.host.schemeOf?.(msg.params.color_scheme ?? "system");
        if (scheme) {
          copy.root.setAttribute(COLOR_SCHEME_ATTRIBUTE, scheme);
        }
        this.host.applyScale?.(copy.root, msg.params);
      }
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
      const rawType = params.type.toLowerCase();
      if (this.styled && rawType === "script") {
        return;
      }
      const type = this.styled && rawType === "iframe" ? "div" : params.type;
      const id = params.element;
      let el: (HTMLElement & Identified) | undefined;
      const signature = this.host.signature(copy.themeKey, params);
      if (id) {
        const existing = find(id);
        if (existing && existing !== copy.root && existing.tagName.toLowerCase() === type.toLowerCase()) {
          el = unstampLeaving(existing);
        } else if (existing && existing !== copy.root) {
          remove(existing);
        }
      }
      const reused = !!el;
      if (!el) {
        el = this.doc().createElement(type) as HTMLElement & Identified;
      }
      if (id) {
        el.__sdId = id;
        copy.ids.set(id, el);
        copy.gone.delete(id);
        copy.stale.delete(id);
      }
      if (this.host.updateStyle) {
        undoUpdatedStyle(el, params.style, this.host.updateStyle);
      }
      if (!reused || el.__sdCreate !== signature) {
        el.className = params.name || "";
        const written = params.attributes ? Object.keys(params.attributes) : [];
        if (this.styled) {
          this.writeContent(el, params);
          el.style.cssText = "";
          if (params.style) {
            this.host.updateStyle?.(el, params.style);
          }
          if (reused) {
            for (const k of el.__sdAttrs ?? []) {
              if (!written.includes(k)) {
                el.removeAttribute(k);
              }
            }
          }
          if (params.attributes) {
            this.host.applyAttributes?.(el, safeStyledAttrs(params.attributes));
          }
        } else {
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
        }
        el.__sdAttrs = written;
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
      const el = this.updated(find(msg.params.element), msg);
      if (!el || el === copy.root) {
        return;
      }
      if (this.styled) {
        this.writeContent(el, msg.params);
        if (msg.params.attributes !== undefined) {
          if (msg.params.attributes) {
            this.host.applyAttributes?.(el, safeStyledAttrs(msg.params.attributes));
          } else {
            Array.from(el.attributes).forEach((attr) => el.removeAttribute(attr.name));
          }
        }
        if (msg.params.style !== undefined) {
          noteUpdatedStyle(el, msg.params.style);
          this.host.updateStyle?.(el, msg.params.style);
        }
        return;
      }
      const className = msg.params.attributes?.["class"];
      if (className === undefined) {
        return;
      }
      if (className === null) {
        el.removeAttribute("class");
      } else {
        el.setAttribute("class", className);
      }
    }
  }

  protected updated(el: HTMLElement | undefined, msg: RequestMessage): HTMLElement | undefined {
    return el && endsPresence(msg) ? unstampLeaving(el) : el;
  }

  protected replayPresence(copy: NonNullable<BatchPage["copy"]>, effects: PresenceElementsParams["effects"]): void {
    for (const { element, presence, lifts, removed, arrival } of effects) {
      const el = element ? this.lookup(copy, element) : undefined;
      if (el && lifts && !el.closest(`[${LEAVING_ATTRIBUTE}]`)) {
        [...this.lifted].filter((inner) => el.contains(inner)).forEach(unstampLeaving);
        stampLeaving(el, this.host.overlay, removed);
        this.lifted.add(el);
      } else if (el && presence !== "hide" && arrival == null) {
        unstampLeaving(el);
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
