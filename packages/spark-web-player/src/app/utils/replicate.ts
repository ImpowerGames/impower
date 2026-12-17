export interface Replica {
  readonly root: HTMLElement;
  of(element: Element): HTMLElement | undefined;
  source(element: Element): HTMLElement | undefined;
  align(): void;
  settleSheets(): void;
  dispose(): void;
}

export interface ReplicaOptions {
  carried: readonly string[];
  copy?: (from: Element, to: Element) => void;
  top?: Element;
}

const MEDIA = "video, audio, source, track, iframe, embed, object";

const SHEET_OWNERS = "style, link[rel~=stylesheet]";

const OFF = "all and (width < 0)";

interface CopiedSheet {
  clone: Element;
  media: string | null;
  text: string;
  attributes: string;
}

const sheetText = (sheet: Element) => (sheet.localName === "link" ? (sheet.getAttribute("href") ?? "") : (sheet.textContent ?? ""));

const attributesOf = (element: Element) => Array.from(element.attributes, (attribute) => `${attribute.name}=${attribute.value}`).join(" ");

const LOADING = ["src", "srcdoc", "data", "autoplay"];

const FRAME_STYLE: [string, string][] = [
  ["position", "fixed"],
  ["left", "0"],
  ["top", "0"],
  ["border", "0"],
  ["margin", "0"],
  ["padding", "0"],
  ["opacity", "0"],
  ["visibility", "hidden"],
  ["pointer-events", "none"],
  ["z-index", "-1"],
];

const BLANK = "<!doctype html><html><head></head><body></body></html>";

const SRCDOC = "about:srcdoc";

const workerControls = (page: Document) => !!page.defaultView?.navigator.serviceWorker?.controller;

const PLACING = "position:absolute !important;margin:0 !important;left:0px !important;top:0px !important;transform:none !important;translate:none !important;rotate:none !important;scale:none !important";

const SIZED = ["flex", "min-width", "max-width", "min-height", "max-height", "aspect-ratio"];

const executes = (name: string) => name.startsWith("on") || name === "autofocus";

export const inert = <T extends Element>(root: T): T => {
  for (const element of [root, ...Array.from(root.querySelectorAll("*"))]) {
    for (const { name } of Array.from(element.attributes)) {
      if (executes(name)) {
        element.removeAttribute(name);
      }
    }
    if (element.localName === "meta") {
      element.removeAttribute("http-equiv");
    }
  }
  return root;
};

const isNode = (value: object): value is Node => typeof (value as Partial<Node>).nodeType === "number";

const isPlain = (value: object) => {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const frames = new WeakMap<HTMLElement, MeasureFrame>();

type FaceSet = FontFaceSet & { add(face: FontFace): unknown; delete(face: FontFace): boolean };

interface Mirrored {
  owner: Element;
  text: string;
  rules: number;
  attributes: string;
}

export class MeasureFrame {
  static for(owner: HTMLElement): MeasureFrame {
    let frame = frames.get(owner);
    if (frame && !frame.srcdoc && workerControls(owner.ownerDocument)) {
      MeasureFrame.release(owner);
      frame = undefined;
    }
    if (!frame) {
      frame = new MeasureFrame(owner);
      frames.set(owner, frame);
    }
    return frame;
  }

  static release(owner: HTMLElement | undefined): void {
    const frame = owner ? frames.get(owner) : undefined;
    if (frame) {
      frames.delete(owner!);
      frame.dispose();
    }
  }

  readonly element: HTMLIFrameElement;

  protected readonly srcdoc: boolean;

  protected mirrored: Mirrored[] = [];

  protected mirrors: Element[] = [];

  protected loading = new Set<Element>();

  protected adopted = new Map<CSSStyleSheet, { copy: CSSStyleSheet; text: string }>();

  protected faces = new Set<FontFace>();

  protected connected = new Set<FontFace>();

  protected overlayMirrors = new Map<Element, Element>();

  protected overlayAnchor: Element | null = null;

  protected switched?: { twin: Element; removed: Element[]; added: Element[]; anchor: Element | null };

  protected ready = false;

  protected constructor(protected readonly owner: HTMLElement) {
    const page = owner.ownerDocument;
    const element = page.createElement("iframe");
    element.setAttribute("aria-hidden", "true");
    element.setAttribute("inert", "");
    element.setAttribute("tabindex", "-1");
    for (const [name, value] of FRAME_STYLE) {
      element.style.setProperty(name, value, "important");
    }
    this.srcdoc = workerControls(page);
    if (this.srcdoc) {
      element.srcdoc = BLANK;
      const loaded = () => {
        if (element.contentWindow?.location.href === SRCDOC) {
          element.removeEventListener("load", loaded);
          this.prepare();
        }
      };
      element.addEventListener("load", loaded);
    }
    page.documentElement.append(element);
    this.element = element;
    if (!this.srcdoc) {
      const doc = this.document;
      doc.open();
      doc.write(BLANK);
      doc.close();
      this.prepare();
    }
  }

  protected prepare() {
    const doc = this.document;
    const page = this.page;
    const view = doc.defaultView;
    const pageView = page.defaultView;
    if (view && pageView) {
      Object.defineProperty(view, "devicePixelRatio", { configurable: true, get: () => pageView.devicePixelRatio });
      const worker = view.navigator.serviceWorker;
      const pageWorker = pageView.navigator.serviceWorker;
      if (this.srcdoc && worker && pageWorker) {
        worker.addEventListener("message", (event) => {
          pageWorker.dispatchEvent(new pageView.MessageEvent("message", { data: event.data, origin: event.origin, lastEventId: event.lastEventId, ports: [...event.ports] }));
        });
        worker.startMessages();
      }
    }
    Object.defineProperties(doc, {
      createElement: { configurable: true, value: page.createElement.bind(page) },
      createElementNS: { configurable: true, value: page.createElementNS.bind(page) },
    });
    doc.body.style.setProperty("margin", "0");
    doc.documentElement.style.setProperty("overflow", "hidden");
    this.ready = true;
    this.sync();
  }

  get document(): Document {
    return this.element.contentDocument!;
  }

  get page(): Document {
    return this.owner.ownerDocument;
  }

  sync(): void {
    if (!this.ready) {
      return;
    }
    const view = this.page.defaultView;
    if (view) {
      this.element.style.setProperty("width", `${view.innerWidth}px`, "important");
      this.element.style.setProperty("height", `${view.innerHeight}px`, "important");
    }
    this.syncRoot();
    this.syncSheets();
    this.syncAdopted();
    this.syncFonts();
  }

  settled(): boolean {
    return this.ready && this.loading.size === 0 && (this.document.fonts?.status ?? "loaded") === "loaded";
  }

  replicate(root: HTMLElement, options: ReplicaOptions): Replica {
    const { carried, copy = () => {} } = options;
    const doc = this.document;
    const region = root.parentElement!;
    const page = this.page;
    this.restoreSheets();
    const chain: Element[] = [];
    for (let at: Element | null = region; at && at !== page.body && at !== page.documentElement; at = at.parentElement) {
      chain.unshift(at);
    }
    const neutral = (child: Element) => {
      const made = inert(doc.importNode(child, true) as Element);
      for (const element of [made, ...Array.from(made.querySelectorAll("*"))]) {
        if (element.matches(MEDIA)) {
          for (const name of LOADING) {
            element.removeAttribute(name);
          }
        } else if (element.matches(SHEET_OWNERS)) {
          element.setAttribute("media", OFF);
          element.removeAttribute("href");
        }
      }
      return made;
    };
    const placed: Element[] = [];
    let regionCopy: HTMLElement = doc.body;
    let liveParent: Element = page.body;
    let top: HTMLElement | undefined;
    let player: HTMLElement | undefined;
    for (const live of chain) {
      const made = inert(doc.importNode(live, false) as HTMLElement);
      for (const child of Array.from(liveParent.children)) {
        if (child === this.element) {
          continue;
        }
        const copied = child === live ? made : neutral(child);
        regionCopy.append(copied);
        if (regionCopy === doc.body) {
          placed.push(copied);
        }
      }
      top ??= made;
      if (live === options.top) {
        player = made;
      }
      regionCopy = made;
      liveParent = live;
    }
    const twin = inert(root.cloneNode(true) as HTMLElement);
    const originals = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))];
    const copies = [twin, ...Array.from(twin.querySelectorAll<HTMLElement>("*"))];
    const forward = new Map<Element, HTMLElement>();
    const back = new Map<Element, HTMLElement>();
    originals.forEach((original, index) => {
      const made = copies[index]!;
      forward.set(original, made);
      back.set(made, original);
    });
    const sheets: CopiedSheet[] = [];
    for (const clone of Array.from(twin.querySelectorAll(SHEET_OWNERS))) {
      const live = back.get(clone);
      if (!live || !this.overlayMirrors.has(live)) {
        continue;
      }
      const media = clone.getAttribute("media");
      clone.setAttribute("media", OFF);
      sheets.push({ clone, media, text: sheetText(clone), attributes: attributesOf(clone) });
    }
    const made = Array.from(region.children)
      .filter((child) => child !== this.element)
      .map((child) => (child === root ? twin : inert(doc.importNode(child, true) as Element)));
    for (const element of made) {
      for (const media of [element, ...Array.from(element.querySelectorAll(MEDIA))]) {
        if (media.matches(MEDIA)) {
          for (const name of LOADING) {
            media.removeAttribute(name);
          }
        }
      }
    }
    regionCopy.append(...made);
    const memo = new Map<object, unknown>();
    const transfer = (value: unknown): unknown => {
      if (value === null || typeof value !== "object") {
        return value;
      }
      if (isNode(value)) {
        return forward.get(value as Element);
      }
      if (memo.has(value)) {
        return memo.get(value);
      }
      if (Array.isArray(value)) {
        const out: unknown[] = [];
        memo.set(value, out);
        for (const item of value) {
          out.push(transfer(item));
        }
        return out;
      }
      if (value instanceof Map) {
        const out = new Map<unknown, unknown>();
        memo.set(value, out);
        for (const [key, item] of value) {
          out.set(transfer(key), transfer(item));
        }
        return out;
      }
      if (value instanceof Set) {
        const out = new Set<unknown>();
        memo.set(value, out);
        for (const item of value) {
          out.add(transfer(item));
        }
        return out;
      }
      if (!isPlain(value)) {
        return value;
      }
      const out: Record<string, unknown> = {};
      memo.set(value, out);
      for (const [key, item] of Object.entries(value)) {
        out[key] = transfer(item);
      }
      return out;
    };
    for (const [original, made] of forward) {
      for (const key of carried) {
        if (Object.prototype.hasOwnProperty.call(original, key)) {
          (made as unknown as Record<string, unknown>)[key] = transfer((original as unknown as Record<string, unknown>)[key]);
        }
      }
      copy(original, made);
    }
    if (top) {
      top.setAttribute("style", `${top.getAttribute("style") ?? ""};${PLACING}`);
      if (player && options.top && player !== regionCopy) {
        this.size(player, options.top);
      }
      this.size(regionCopy, region);
    }
    const ownMedia = new Map<Element, string | null>();
    let switchedHere = false;
    let disposed = false;
    const scrolled = originals.flatMap((original): [HTMLElement, number, number][] =>
      original.scrollTop !== 0 || original.scrollLeft !== 0 ? [[forward.get(original)!, original.scrollTop, original.scrollLeft]] : [],
    );
    return {
      root: twin,
      of: (element) => forward.get(element),
      source: (element) => back.get(element),
      align: () => {
        if (top) {
          this.align(top, regionCopy, region);
        }
        for (const [made, y, x] of scrolled) {
          made.scrollTop = y;
          made.scrollLeft = x;
        }
      },
      settleSheets: () => {
        if (disposed) {
          return;
        }
        const known = new Set(sheets.map(({ clone }) => clone));
        const touched =
          Array.from(twin.querySelectorAll(SHEET_OWNERS)).some((sheet) => !known.has(sheet)) ||
          sheets.some(({ clone, text, attributes }) => !twin.contains(clone) || sheetText(clone) !== text || attributesOf(clone) !== attributes);
        if (touched || (switchedHere && this.switched?.twin !== twin)) {
          switchedHere = true;
          this.switchSheets(sheets, twin, ownMedia);
        }
      },
      dispose: () => {
        disposed = true;
        if (this.switched?.twin === twin) {
          this.restoreSheets();
        }
        if (top) {
          for (const element of placed) {
            element.remove();
          }
        } else {
          for (const element of made) {
            element.remove();
          }
        }
      },
    };
  }

  dispose(): void {
    for (const face of this.faces) {
      (this.document?.fonts as FaceSet | undefined)?.delete(face);
    }
    this.faces.clear();
    this.element.remove();
  }

  protected switchSheets(sheets: CopiedSheet[], twin: HTMLElement, ownMedia: Map<Element, string | null>) {
    this.restoreSheets();
    const head = this.document.head;
    const anchor = this.overlayAnchor;
    const removed = [...this.overlayMirrors.values()];
    for (const mirror of removed) {
      mirror.remove();
    }
    const media = new Map(sheets.map((sheet): [Element, string | null] => [sheet.clone, sheet.media]));
    const added: Element[] = [];
    for (const sheet of Array.from(twin.querySelectorAll(SHEET_OWNERS))) {
      if (sheet.getAttribute("media") !== OFF) {
        ownMedia.set(sheet, sheet.getAttribute("media"));
      }
      const mirror = this.document.importNode(sheet, true) as Element;
      if (mirror.getAttribute("media") === OFF) {
        const original = ownMedia.has(sheet) ? ownMedia.get(sheet)! : (media.get(sheet) ?? null);
        if (original === null) {
          mirror.removeAttribute("media");
        } else {
          mirror.setAttribute("media", original);
        }
      }
      sheet.setAttribute("media", OFF);
      head.insertBefore(mirror, anchor?.parentNode === head ? anchor : null);
      this.track(mirror);
      added.push(mirror);
    }
    this.switched = { twin, removed, added, anchor };
  }

  protected track(mirror: Element) {
    if (mirror.localName !== "link" || !mirror.hasAttribute("href")) {
      return;
    }
    this.loading.add(mirror);
    const done = () => this.loading.delete(mirror);
    mirror.addEventListener("load", done, { once: true });
    mirror.addEventListener("error", done, { once: true });
  }

  protected restoreSheets() {
    const switched = this.switched;
    if (!switched) {
      return;
    }
    this.switched = undefined;
    const head = this.document.head;
    for (const mirror of switched.added) {
      this.loading.delete(mirror);
      mirror.remove();
    }
    for (const mirror of switched.removed) {
      head.insertBefore(mirror, switched.anchor?.parentNode === head ? switched.anchor : null);
    }
  }

  protected size(regionCopy: HTMLElement, region: Element) {
    const box = this.page.defaultView?.getComputedStyle(region);
    const sizing = box ? [`box-sizing:${box.boxSizing} !important`, `width:${box.width} !important`, `height:${box.height} !important`] : [];
    for (const name of SIZED) {
      sizing.push(`${name}:${name.startsWith("min") ? "0" : name.startsWith("max") ? "none" : name === "flex" ? "none" : "auto"} !important`);
    }
    regionCopy.setAttribute("style", `${regionCopy.getAttribute("style") ?? ""};${sizing.join(";")}`);
  }

  protected align(top: HTMLElement, regionCopy: HTMLElement, region: HTMLElement) {
    const live = region.getBoundingClientRect();
    const made = regionCopy.getBoundingClientRect();
    let x = 1;
    let y = 1;
    if (live.width > 0 && live.height > 0 && made.width > 0 && made.height > 0) {
      x = live.width / made.width;
      y = live.height / made.height;
    }
    if (Math.abs(x - 1) > 1e-6 || Math.abs(y - 1) > 1e-6) {
      top.style.setProperty("transform-origin", "0 0", "important");
      top.style.setProperty("transform", `scale(${x}, ${y})`, "important");
    } else {
      x = 1;
      y = 1;
    }
    top.style.setProperty("left", `${live.left - made.left * x}px`, "important");
    top.style.setProperty("top", `${live.top - made.top * y}px`, "important");
  }

  protected syncRoot() {
    const from = this.page.documentElement;
    const to = this.document.documentElement;
    for (const { name } of Array.from(to.attributes)) {
      if (name !== "style" && !from.hasAttribute(name)) {
        to.removeAttribute(name);
      }
    }
    for (const { name, value } of Array.from(from.attributes)) {
      if (name !== "style" && !executes(name) && to.getAttribute(name) !== value) {
        to.setAttribute(name, value);
      }
    }
    const style = `${from.getAttribute("style") ?? ""};overflow:hidden`;
    if (to.getAttribute("style") !== style) {
      to.setAttribute("style", style);
    }
    const body = this.page.body;
    const frameBody = this.document.body;
    if (body && frameBody) {
      for (const { name } of Array.from(frameBody.attributes)) {
        if (!body.hasAttribute(name)) {
          frameBody.removeAttribute(name);
        }
      }
      for (const { name, value } of Array.from(body.attributes)) {
        if (!executes(name) && frameBody.getAttribute(name) !== value) {
          frameBody.setAttribute(name, value);
        }
      }
    }
  }

  protected syncSheets() {
    const region = this.owner.parentElement ?? this.owner;
    const current: Mirrored[] = [];
    for (const element of Array.from(this.page.querySelectorAll<HTMLStyleElement | HTMLLinkElement>(SHEET_OWNERS))) {
      if (region.contains(element) && !this.owner.contains(element)) {
        continue;
      }
      let rules = -1;
      try {
        rules = element.sheet?.cssRules.length ?? -1;
      } catch {
        rules = -1;
      }
      const written = element.localName === "link" ? element.outerHTML : (element.textContent ?? "");
      const text = written.trim() === "" && rules > 0 ? Array.from((element as HTMLStyleElement).sheet!.cssRules, (rule) => rule.cssText).join("\n") : written;
      current.push({ owner: element, text, rules, attributes: attributesOf(element) });
    }
    const same =
      current.length === this.mirrored.length &&
      current.every((entry, index) => {
        const was = this.mirrored[index]!;
        return was.owner === entry.owner && was.rules === entry.rules && was.text === entry.text && was.attributes === entry.attributes;
      });
    if (same) {
      return;
    }
    this.restoreSheets();
    for (const mirror of this.mirrors) {
      mirror.remove();
    }
    this.loading.clear();
    this.overlayMirrors.clear();
    const head = this.document.head;
    this.mirrors = current.map(({ owner, text }) => {
      const mirror = this.document.importNode(owner, true) as Element;
      if (mirror.localName === "style" && (owner.textContent ?? "").trim() === "" && text !== "") {
        mirror.textContent = text;
      }
      this.track(mirror);
      head.append(mirror);
      if (this.owner.contains(owner)) {
        this.overlayMirrors.set(owner, mirror);
      }
      return mirror;
    });
    this.mirrored = current;
    const overlay = [...this.overlayMirrors.values()];
    this.overlayAnchor = overlay.length
      ? overlay[overlay.length - 1]!.nextElementSibling
      : (this.mirrors.find((_, index) => (this.owner.compareDocumentPosition(current[index]!.owner) & 4) !== 0) ?? null);
  }

  protected syncAdopted() {
    const sheets = (this.page as Document & { adoptedStyleSheets?: CSSStyleSheet[] }).adoptedStyleSheets;
    const view = this.document.defaultView as (Window & typeof globalThis) | null;
    if (!sheets || !view?.CSSStyleSheet || !("adoptedStyleSheets" in this.document)) {
      return;
    }
    let changed = sheets.length !== this.adopted.size;
    const next = new Map<CSSStyleSheet, { copy: CSSStyleSheet; text: string }>();
    for (const sheet of sheets) {
      const text = Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n");
      let entry = this.adopted.get(sheet);
      if (!entry || entry.text !== text) {
        const made = new view.CSSStyleSheet();
        made.replaceSync(text);
        entry = { copy: made, text };
        changed = true;
      }
      next.set(sheet, entry);
    }
    if (changed) {
      this.adopted = next;
      (this.document as Document & { adoptedStyleSheets: CSSStyleSheet[] }).adoptedStyleSheets = [...next.values()].map((entry) => entry.copy);
    }
  }

  protected syncFonts() {
    const page = this.page.fonts;
    const fonts = this.document.fonts as FaceSet | undefined;
    if (!page || !fonts) {
      return;
    }
    const present = new Set<FontFace>();
    page.forEach((face) => {
      present.add(face);
      if (this.faces.has(face) || this.connected.has(face)) {
        return;
      }
      try {
        fonts.add(face);
        this.faces.add(face);
      } catch {
        this.connected.add(face);
      }
    });
    for (const face of this.faces) {
      if (!present.has(face)) {
        fonts.delete(face);
        this.faces.delete(face);
      }
    }
    for (const face of this.connected) {
      if (!present.has(face)) {
        this.connected.delete(face);
      }
    }
  }
}
