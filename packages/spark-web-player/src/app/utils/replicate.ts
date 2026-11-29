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

const OFF = "not all";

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

const PLACED = /^(position|left|top|right|bottom|inset.*|margin.*|transform|translate|rotate|scale|transition.*|animation.*)$/;

const PLACING = "position:absolute !important;margin:0 !important;left:0px !important;top:0px !important;transform:none !important;translate:none !important;rotate:none !important;scale:none !important";

const SIZED = ["flex", "min-width", "max-width", "min-height", "max-height", "aspect-ratio"];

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
}

export class MeasureFrame {
  static for(owner: HTMLElement): MeasureFrame {
    let frame = frames.get(owner);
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

  protected mirrored: Mirrored[] = [];

  protected mirrors: Element[] = [];

  protected loading = new Set<Element>();

  protected adopted = new Map<CSSStyleSheet, { copy: CSSStyleSheet; rules: number }>();

  protected faces = new Set<FontFace>();

  protected connected = new Set<FontFace>();

  protected overlayMirrors = new Map<Element, Element>();

  protected generation = 0;

  protected dressed?: { key: string; top: HTMLElement };

  protected switched?: { mirrors: [Element, string | null][]; clones: Element[] };

  protected constructor(protected readonly owner: HTMLElement) {
    const page = owner.ownerDocument;
    const element = page.createElement("iframe");
    element.setAttribute("aria-hidden", "true");
    element.setAttribute("tabindex", "-1");
    for (const [name, value] of FRAME_STYLE) {
      element.style.setProperty(name, value, "important");
    }
    (page.body ?? page.documentElement).append(element);
    this.element = element;
    const doc = this.document;
    doc.open();
    doc.write("<!doctype html><html><head></head><body></body></html>");
    doc.close();
    const view = doc.defaultView;
    const pageView = page.defaultView;
    if (view && pageView) {
      Object.defineProperty(view, "devicePixelRatio", { configurable: true, get: () => pageView.devicePixelRatio });
    }
    Object.defineProperties(doc, {
      createElement: { configurable: true, value: page.createElement.bind(page) },
      createElementNS: { configurable: true, value: page.createElementNS.bind(page) },
    });
    doc.body.style.setProperty("margin", "0");
    doc.documentElement.style.setProperty("overflow", "hidden");
    this.sync();
  }

  get document(): Document {
    return this.element.contentDocument!;
  }

  get page(): Document {
    return this.owner.ownerDocument;
  }

  sync(): void {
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
    return this.loading.size === 0 && (this.document.fonts?.status ?? "loaded") === "loaded";
  }

  replicate(root: HTMLElement, options: ReplicaOptions): Replica {
    const { carried, copy = () => {} } = options;
    const doc = this.document;
    const region = root.parentElement!;
    const page = this.page;
    this.restoreSheets();
    const chain: Element[] = [];
    for (let at: Element | null = region; at && at !== page.body && at !== page.documentElement; at = at === options.top ? null : at.parentElement) {
      chain.unshift(at);
    }
    let regionCopy: HTMLElement = doc.body;
    let top: HTMLElement | undefined;
    for (const live of chain) {
      const made = live === chain[0] ? this.dressedTop(live) : (doc.importNode(live, false) as HTMLElement);
      regionCopy.append(made);
      top ??= made;
      regionCopy = made;
    }
    const twin = root.cloneNode(true) as HTMLElement;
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
      .map((child) => (child === root ? twin : (doc.importNode(child, true) as Element)));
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
    if (top && regionCopy !== top) {
      this.size(regionCopy, region);
    } else if (top) {
      this.size(top, region);
    }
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
        const known = new Set(sheets.map(({ clone }) => clone));
        const touched =
          Array.from(twin.querySelectorAll(SHEET_OWNERS)).some((sheet) => !known.has(sheet)) ||
          sheets.some(({ clone, text, attributes }) => !twin.contains(clone) || sheetText(clone) !== text || attributesOf(clone) !== attributes);
        if (touched) {
          this.switchSheets(sheets);
        }
      },
      dispose: () => {
        if (sheets.some(({ clone }) => this.switched?.clones.includes(clone))) {
          this.restoreSheets();
        }
        if (top) {
          top.remove();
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

  protected dressedTop(liveTop: Element): HTMLElement {
    const key = this.dressKey(liveTop);
    if (this.dressed?.key === key) {
      return this.dressed.top.cloneNode(false) as HTMLElement;
    }
    const top = this.document.importNode(liveTop, false) as HTMLElement;
    this.dress(top, liveTop);
    this.dressed = { key, top: top.cloneNode(false) as HTMLElement };
    return top;
  }

  protected dressKey(liveTop: Element): string {
    const view = this.page.defaultView;
    const computed = view?.getComputedStyle(liveTop);
    const parts: unknown[] = [
      this.generation,
      view?.innerWidth,
      view?.innerHeight,
      view?.devicePixelRatio,
      view?.matchMedia?.("(prefers-color-scheme: dark)").matches,
      (liveTop as HTMLElement).offsetWidth,
      (liveTop as HTMLElement).offsetHeight,
      computed?.font,
      computed?.color,
      computed?.lineHeight,
      computed?.direction,
      computed?.writingMode,
      computed?.visibility,
    ];
    for (let el: Element | null = liveTop; el; el = el.parentElement) {
      parts.push(`${el.localName} ${attributesOf(el)}`);
    }
    return parts.join("\n");
  }

  protected switchSheets(sheets: CopiedSheet[]) {
    const mirrors: [Element, string | null][] = [];
    for (const mirror of this.overlayMirrors.values()) {
      mirrors.push([mirror, mirror.getAttribute("media")]);
      mirror.setAttribute("media", OFF);
    }
    const clones: Element[] = [];
    for (const { clone, media } of sheets) {
      if (clone.getAttribute("media") === OFF) {
        if (media === null) {
          clone.removeAttribute("media");
        } else {
          clone.setAttribute("media", media);
        }
      }
      clones.push(clone);
    }
    this.switched = { mirrors, clones };
  }

  protected restoreSheets() {
    const switched = this.switched;
    if (!switched) {
      return;
    }
    this.switched = undefined;
    for (const [mirror, media] of switched.mirrors) {
      if (media === null) {
        mirror.removeAttribute("media");
      } else {
        mirror.setAttribute("media", media);
      }
    }
    for (const clone of switched.clones) {
      clone.setAttribute("media", OFF);
    }
  }

  protected size(regionCopy: HTMLElement, region: HTMLElement) {
    const box = this.page.defaultView?.getComputedStyle(region);
    const sizing = box ? [`box-sizing:${box.boxSizing} !important`, `width:${box.width} !important`, `height:${box.height} !important`] : [];
    for (const name of SIZED) {
      sizing.push(`${name}:${name.startsWith("min") ? "0" : name.startsWith("max") ? "none" : name === "flex" ? "none" : "auto"} !important`);
    }
    regionCopy.setAttribute("style", `${regionCopy.getAttribute("style") ?? ""};${sizing.join(";")}`);
  }

  protected dress(top: HTMLElement, liveTop: Element) {
    const view = this.page.defaultView;
    const computed = view?.getComputedStyle(liveTop);
    const rooted = view?.getComputedStyle(this.page.documentElement);
    const declarations: string[] = [];
    if (computed) {
      for (const name of Array.from(computed)) {
        if (PLACED.test(name)) {
          continue;
        }
        const value = computed.getPropertyValue(name);
        if (name.startsWith("--") && rooted?.getPropertyValue(name) === value) {
          continue;
        }
        declarations.push(`${name}:${value}`);
      }
    }
    declarations.push(PLACING);
    top.setAttribute("style", declarations.join(";"));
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
      if (name !== "style" && to.getAttribute(name) !== value) {
        to.setAttribute(name, value);
      }
    }
    const style = `${from.getAttribute("style") ?? ""};overflow:hidden`;
    if (to.getAttribute("style") !== style) {
      to.setAttribute("style", style);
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
      current.push({ owner: element, text: element.localName === "link" ? element.outerHTML : (element.textContent ?? ""), rules });
    }
    const same =
      current.length === this.mirrored.length &&
      current.every((entry, index) => {
        const was = this.mirrored[index]!;
        return was.owner === entry.owner && was.rules === entry.rules && was.text === entry.text;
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
    this.generation += 1;
    const head = this.document.head;
    this.mirrors = current.map(({ owner, text }) => {
      const mirror = this.document.importNode(owner, true) as Element;
      if (mirror.localName === "link") {
        this.loading.add(mirror);
        const done = () => this.loading.delete(mirror);
        mirror.addEventListener("load", done, { once: true });
        mirror.addEventListener("error", done, { once: true });
      } else if (mirror.localName === "style") {
        const sheet = (owner as HTMLStyleElement).sheet;
        if (sheet && text.trim() === "" && sheet.cssRules.length > 0) {
          mirror.textContent = Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n");
        }
      }
      head.append(mirror);
      if (this.owner.contains(owner)) {
        this.overlayMirrors.set(owner, mirror);
      }
      return mirror;
    });
    this.mirrored = current;
  }

  protected syncAdopted() {
    const sheets = (this.page as Document & { adoptedStyleSheets?: CSSStyleSheet[] }).adoptedStyleSheets;
    const view = this.document.defaultView as (Window & typeof globalThis) | null;
    if (!sheets || !view?.CSSStyleSheet || !("adoptedStyleSheets" in this.document)) {
      return;
    }
    let changed = sheets.length !== this.adopted.size;
    const next = new Map<CSSStyleSheet, { copy: CSSStyleSheet; rules: number }>();
    for (const sheet of sheets) {
      const rules = sheet.cssRules.length;
      let entry = this.adopted.get(sheet);
      if (!entry || entry.rules !== rules) {
        const made = new view.CSSStyleSheet();
        made.replaceSync(Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n"));
        entry = { copy: made, rules };
        changed = true;
      }
      next.set(sheet, entry);
    }
    if (changed) {
      this.generation += 1;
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
