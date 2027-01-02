import { ownEntry, setOwnEntry } from "../../../core/utils/ownEntry";
import {
  BOOLEAN_ATTRIBUTES,
  drawsSource,
  ENGINE_PROPS,
  imageSourceOf,
  isAttributeProp,
  isReservedAttribute,
  toDataAttributeName,
  WIDGET_CONTROL_ATTRIBUTE,
} from "@impower/sparkdown/src/compiler/syntax";
import type {
  BodyNode,
  ContentPart,
  ElementNode,
  EventBinding,
  PictureValue,
  PropValue,
} from "@impower/sparkdown/src/compiler/types";
import type { Argument, ValueMap } from "@impower/sparkdown/src/vm";
import { hyphenateName } from "../../../../../../sparkle-style-transformer/src/utils/hyphenateName";
import type { Event } from "../../../core/types/Event";
import type { Element } from "../classes/helpers/Element";
import type { ElementState } from "../types/ElementState";
import type { StreamEntry } from "../types/StreamState";
import { isPlainRichText, type RichTextSegment } from "../utils/parseRichText";
import { contentHasBinding, isReactiveProp, type PropResolver } from "./PropResolver";
import type { ReactiveDeps, ReactiveEnv } from "./storyValues";
import type { VmBindingRuntime } from "./VmBindingRuntime";

export interface ReactiveText {
  element: Element;
  content: ContentPart[];
  last: string;
  deps: ReactiveDeps;
}

export interface ReactiveAttr {
  element: Element;
  prop: string;
  propValue: PropValue;
  boolean: boolean;
  last: string | null;
  deps: ReactiveDeps;
}

export interface ReactiveSliderFill {
  element: Element;
  value: PropValue;
  min: PropValue;
  max: PropValue;
  last: string;
  deps: ReactiveDeps;
}

export interface ReactiveStyle {
  element: Element;
  prop: string;
  propValue: PropValue;
  last: string | null;
  deps: ReactiveDeps;
}

export interface ReactiveImage {
  element: Element;
  source: PropValue;
  last: string | undefined;
  deps: ReactiveDeps;
}

export interface EntryLabels {
  parent: Element;
  entry: StreamEntry;
}

export interface ElementScope {
  env: ReactiveEnv;
  texts: ReactiveText[];
  attrs: ReactiveAttr[];
  styles: ReactiveStyle[];
  sliderFills: ReactiveSliderFill[];
  images: ReactiveImage[];
  labels?: EntryLabels;
}

export interface CreatedProps {
  labels: { variant?: unknown; speaker?: unknown };
  style: Record<string, string | null>;
  attributes: Record<string, string | null>;
}

export interface SparkleDomHost<Scope extends ElementScope> {
  createElement(parent: Element, state: ElementState, before?: Element | null): Element;
  updateElement(element: Element, state: ElementState): void;
  createImage(parent: Element, images: unknown[], property: string): Element;
  mountChildren(parent: Element, children: BodyNode[], scope: Scope): void;
  listen(element: Element, event: string, respond: (event: Event) => void): void;
  created(element: Element, node: ElementNode, scope: Scope, props: CreatedProps): void;
  mounted(element: Element, node: ElementNode, scope: Scope): void;
}

export interface InputWidget {
  inputType: string;
  attributes?: Record<string, string>;
}

export const INPUT_WIDGETS: Record<string, InputWidget> = {
  input: { inputType: "text" },
  slider: { inputType: "range" },
  checkbox: { inputType: "checkbox" },
  radio: { inputType: "radio" },
  switch: { inputType: "checkbox", attributes: { role: "switch" } },
};

const ELEMENT_TAGS: Record<string, string> = {
  link: "a",
  button: "button",
  label: "label",
  span: "span",
  divider: "hr",
  list: "ul",
  orderedlist: "ol",
  item: "li",
  table: "table",
  tablehead: "thead",
  tablebody: "tbody",
  tablefoot: "tfoot",
  tablerow: "tr",
  head: "th",
  cell: "td",
  strong: "strong",
  emphasis: "em",
  quote: "blockquote",
  citation: "cite",
  h1: "h1",
  h2: "h2",
  h3: "h3",
  h4: "h4",
  h5: "h5",
  h6: "h6",
  code: "code",
  kbd: "kbd",
  preformatted: "pre",
  paragraph: "p",
  small: "small",
  sub: "sub",
  sup: "sup",
  figure: "figure",
  caption: "figcaption",
  picture: "img",
  article: "article",
  section: "section",
  header: "header",
  footer: "footer",
  form: "form",
  fieldset: "fieldset",
  legend: "legend",
  foldout: "details",
  modal: "dialog",
  progress: "progress",
};

const IMPLICIT_LABEL_TAGS: Record<string, { type: string; name: string }> = {
  foldout: { type: "summary", name: "foldoutlabel" },
};

type PropEntry = [prop: string, propValue: PropValue];

interface ElementProps {
  resolved: Record<string, unknown>;
  style: Record<string, string | null>;
  attributes: Record<string, string | null>;
  styles: Omit<ReactiveStyle, "element">[];
  attrs: Omit<ReactiveAttr, "element">[];
}

const renderedProps = (node: ElementNode): PropEntry[] =>
  Object.entries(node.props).filter(([prop]) => !ENGINE_PROPS.has(prop) && !drawsSource(node.tag, prop));

export const imageKey = (image: PictureValue | string | undefined): string | undefined => JSON.stringify(image);

const attributeNameOf = (prop: string): string | undefined =>
  isAttributeProp(prop) ? toDataAttributeName(prop) : undefined;

const styleState = (style: ElementProps["style"]): ElementState =>
  Object.keys(style).length > 0 ? { style } : {};

const optionValueOf = (content: ContentPart[]): PropValue => {
  const only = content.length === 1 ? content[0] : undefined;
  if (only?.kind === "binding") {
    return { kind: "binding", binding: only.binding };
  }
  return contentHasBinding(content)
    ? { kind: "content", content }
    : { kind: "literal", value: content.map((part) => (part.kind === "literal" ? part.text : "")).join("") };
};

const eventTableOf = (event: Event | undefined): ValueMap => {
  const payload = (event ?? {}) as {
    value?: unknown;
    checked?: unknown;
    key?: unknown;
    type?: unknown;
  };
  const table: Record<string, boolean | number | string> = {};
  if (payload.value != null) {
    table["value"] =
      typeof payload.value === "number" || typeof payload.value === "boolean"
        ? payload.value
        : String(payload.value);
  }
  if (payload.checked != null) {
    table["checked"] = Boolean(payload.checked);
  }
  if (payload.key != null) {
    table["key"] = String(payload.key);
  }
  if (payload.type != null) {
    table["type"] = String(payload.type);
  }
  return table;
};

export class SparkleDomRenderer<Scope extends ElementScope> {
  constructor(
    protected readonly _bindings: VmBindingRuntime,
    protected readonly _props: PropResolver,
    protected readonly _host: SparkleDomHost<Scope>,
  ) {}

  mountElement(parent: Element, node: ElementNode, scope: Scope, before: Element | null): Element {
    const el = this.createNodeElement(parent, node, scope, before);
    this._host.mounted(el, node, scope);
    return el;
  }

  protected createNodeElement(parent: Element, node: ElementNode, scope: Scope, before: Element | null): Element {
    const name = [node.tag, ...node.classes].join(" ");
    const widget = ownEntry(INPUT_WIDGETS, node.tag);
    if (widget) {
      return this.mountInputWidget(parent, node, scope, name, widget, before);
    }
    if (node.tag === "select") {
      return this.mountSelect(parent, node, scope, name, before);
    }
    if (node.tag === "textarea") {
      return this.mountTextarea(parent, node, scope, name, before);
    }
    if (node.tag === "option") {
      return this.mountOption(parent, node, scope, name, before);
    }
    const props = this.evaluateElementProps(renderedProps(node), scope.env);
    const { style, attributes } = props;
    const labels = this.labelsOf(props, scope.labels?.parent === parent ? scope.labels.entry : undefined);
    const el = this._host.createElement(
      parent,
      {
        type: ownEntry(ELEMENT_TAGS, node.tag) ?? "div",
        name,
        ...styleState(style),
        ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
      },
      before,
    );
    this._host.created(el, node, scope, { labels, style, attributes });
    this.bindProps(el, props, scope);
    this.mountContent(el, node, scope);
    this.mountEvents(el, node.events, scope);
    this._host.mountChildren(el, node.children, scope);
    return el;
  }

  protected labelsOf({ resolved, attributes }: ElementProps, entry: StreamEntry | undefined): CreatedProps["labels"] {
    if (!entry) {
      return { variant: resolved["variant"], speaker: resolved["speaker"] };
    }
    const { variant, speaker } = entry;
    for (const [prop, value] of Object.entries({ variant, speaker })) {
      if (value) {
        attributes[toDataAttributeName(prop)] = value;
      } else {
        delete attributes[toDataAttributeName(prop)];
      }
    }
    return { variant, speaker };
  }

  protected mountContent(el: Element, node: ElementNode, scope: Scope): void {
    const implicitLabel = ownEntry(IMPLICIT_LABEL_TAGS, node.tag);
    const source = imageSourceOf(node);
    if (source) {
      this.mountImageSource(el, source, scope);
    } else if (implicitLabel && node.content && node.content.length > 0) {
      const labelEl = this._host.createElement(el, { name: implicitLabel.name, type: implicitLabel.type });
      this.mountTextContent(labelEl, node.content, scope);
    } else if (node.tag === "image") {
      this.mountImageContent(el, node.content, "background_image", scope.env);
    } else if (node.tag === "mask") {
      this.mountImageContent(el, node.content, "mask_image", scope.env);
    } else {
      this.mountTextContent(el, node.content, scope);
    }
  }

  protected mountInputWidget(
    parent: Element,
    node: ElementNode,
    scope: Scope,
    name: string,
    widget: InputWidget,
    before: Element | null,
  ): Element {
    if (!node.content || node.content.length === 0) {
      return this.mountInputControl(parent, node, scope, name, widget, before);
    }
    const entries = renderedProps(node);
    const labelProps = this.evaluateElementProps(
      entries.filter(([prop]) => !isAttributeProp(prop)),
      scope.env,
    );
    const controlProps = Object.fromEntries(entries.filter(([prop]) => isAttributeProp(prop)));
    const toggle = widget.inputType === "checkbox" || widget.inputType === "radio";
    const label = this._host.createElement(parent, { type: "label", name, ...styleState(labelProps.style) }, before);
    this.bindProps(label, labelProps, scope);
    if (!toggle) {
      this.mountTextContent(label, node.content, scope);
    }
    this.mountInputControl(label, { ...node, props: controlProps }, scope, "control", widget, null, true);
    if (toggle) {
      this.mountTextContent(label, node.content, scope);
    }
    return label;
  }

  protected mountTextarea(
    parent: Element,
    node: ElementNode,
    scope: Scope,
    name: string,
    before: Element | null,
  ): Element {
    const props = this.evaluateElementProps(renderedProps(node), scope.env);
    const el = this._host.createElement(
      parent,
      { type: "textarea", name, attributes: props.attributes, ...styleState(props.style) },
      before,
    );
    this.bindProps(el, props, scope);
    this.mountEvents(el, node.events, scope);
    return el;
  }

  protected mountSelect(
    parent: Element,
    node: ElementNode,
    scope: Scope,
    name: string,
    before: Element | null,
  ): Element {
    const { style, styles, attributes, attrs } = this.evaluateElementProps(renderedProps(node), scope.env);
    const { value: selected, ...others } = attributes;
    const el = this._host.createElement(
      parent,
      { type: "select", name, attributes: others, ...styleState(style) },
      before,
    );
    this.bindStyles(el, styles, scope);
    this._host.mountChildren(el, node.children, scope);
    if (selected !== undefined) {
      this._host.updateElement(el, { attributes: { value: selected } });
    }
    this.bindAttrs(el, attrs.filter(({ prop }) => prop === "value"), scope);
    this.bindAttrs(el, attrs.filter(({ prop }) => prop !== "value"), scope);
    this.mountEvents(el, node.events, scope);
    return el;
  }

  protected mountOption(
    parent: Element,
    node: ElementNode,
    scope: Scope,
    name: string,
    before: Element | null,
  ): Element {
    const entries = renderedProps(node).filter(([prop]) => !isReservedAttribute(prop));
    if (node.content && !entries.some(([prop]) => prop === "value")) {
      entries.push(["value", optionValueOf(node.content)]);
    }
    const props = this.evaluateElementProps(entries, scope.env, hyphenateName);
    const el = this._host.createElement(parent, { type: "option", name, attributes: props.attributes }, before);
    this.mountTextContent(el, node.content, scope);
    this.bindProps(el, props, scope);
    this.mountEvents(el, node.events, scope);
    return el;
  }

  protected mountEvents(el: Element, events: EventBinding[], scope: Scope): void {
    for (const name of new Set(events.map((ev) => ev.event))) {
      this.mountEvent(el, name, events.filter((ev) => ev.event === name), scope);
    }
  }

  protected mountTextContent(parent: Element, content: ContentPart[] | undefined, scope: Scope): void {
    if (!content || content.length === 0) {
      return;
    }
    const { text, segments: runs, deps } = this._props.resolveContentTracked(content, scope.env);
    const plain = isPlainRichText(runs);
    const span = this._host.createElement(parent, {
      type: "span",
      ...(plain ? { content: { text: runs[0]?.text ?? "" } } : {}),
      style: { display: "inline" },
    });
    if (!plain) {
      this.mountRichTextSegments(span, runs);
    }
    if (contentHasBinding(content)) {
      scope.texts.push({ element: span, content, last: text, deps });
    }
  }

  mountRichTextSegments(parent: Element, runs: RichTextSegment[]): void {
    for (const run of runs) {
      this._host.createElement(parent, {
        type: run.tag ?? "span",
        ...(run.classes?.length ? { name: run.classes.join(" ") } : {}),
        content: { text: run.text },
        style: { display: "inline", ...(run.style ?? {}) },
      });
    }
  }

  protected mountImageContent(
    parent: Element,
    content: ContentPart[] | undefined,
    property: string,
    env: ReactiveEnv,
  ): void {
    const value = content && content.length > 0 ? this._props.resolveContent(content, env) : undefined;
    this._host.createImage(parent, [value], property);
  }

  protected mountImageSource(parent: Element, source: PropValue, scope: Scope): void {
    const { value: image, deps } = this._bindings.tracked(() => this._props.resolveImage(source, scope.env));
    const element = this._host.createImage(parent, [image], "background_image");
    if (isReactiveProp(source)) {
      scope.images.push({ element, source, last: imageKey(image), deps });
    }
  }

  computeFillPercentage(value: PropValue, min: PropValue, max: PropValue, env: ReactiveEnv): string {
    const num = (p: PropValue): number => {
      const n = Number(this._props.resolveProp(p, env));
      return Number.isNaN(n) ? 0 : n;
    };
    const v = num(value);
    const lo = num(min);
    const hi = num(max);
    const pct = hi === lo ? 0 : ((v - lo) / (hi - lo)) * 100;
    return `${Math.max(0, Math.min(100, pct))}%`;
  }

  protected evaluateElementProps(
    entries: PropEntry[],
    env: ReactiveEnv,
    attributeOf: (prop: string) => string | undefined = attributeNameOf,
  ): ElementProps {
    const props: ElementProps = { resolved: {}, style: {}, attributes: {}, styles: [], attrs: [] };
    for (const [prop, propValue] of entries) {
      const attribute = attributeOf(prop);
      const reactive = isReactiveProp(propValue);
      if (attribute === undefined) {
        const { value: last, deps } = this._bindings.tracked(() => this._props.resolveStyle(prop, propValue, env));
        setOwnEntry(props.resolved, prop, last);
        setOwnEntry(props.style, prop, last);
        if (reactive) {
          props.styles.push({ prop, propValue, last, deps });
        }
        continue;
      }
      const { value: resolved, deps } = this._bindings.tracked(() => this._props.resolveShown(propValue, env));
      setOwnEntry(props.resolved, prop, resolved);
      const boolean = BOOLEAN_ATTRIBUTES.has(prop);
      const last = this._props.propToAttr(resolved, boolean);
      setOwnEntry(props.attributes, attribute, last);
      if (reactive) {
        props.attrs.push({ prop: attribute, propValue, boolean, last, deps });
      }
    }
    return props;
  }

  protected bindProps(element: Element, { styles, attrs }: ElementProps, scope: Scope): void {
    this.bindStyles(element, styles, scope);
    this.bindAttrs(element, attrs, scope);
  }

  protected bindStyles(element: Element, styles: ElementProps["styles"], scope: Scope): void {
    for (const style of styles) {
      scope.styles.push({ element, ...style });
    }
  }

  protected bindAttrs(element: Element, attrs: ElementProps["attrs"], scope: Scope): void {
    for (const attr of attrs) {
      scope.attrs.push({ element, ...attr });
    }
  }

  protected mountInputControl(
    parent: Element,
    node: ElementNode,
    scope: Scope,
    name: string,
    widget: InputWidget,
    before: Element | null,
    labelled = false,
  ): Element {
    const props = this.evaluateElementProps(renderedProps(node), scope.env);
    const attributes = {
      type: widget.inputType,
      ...widget.attributes,
      ...(labelled ? { [WIDGET_CONTROL_ATTRIBUTE]: "" } : {}),
      ...props.attributes,
    };
    const el = this._host.createElement(
      parent,
      { type: "input", name, attributes, ...styleState(props.style) },
      before,
    );
    this.bindProps(el, props, scope);
    if (widget.inputType === "range") {
      this.mountSliderFill(el, node, scope);
    }
    this.mountEvents(el, node.events, scope);
    return el;
  }

  protected mountSliderFill(el: Element, node: ElementNode, scope: Scope): void {
    const value = node.props["value"];
    if (!value) return;
    const min: PropValue = node.props["min"] ?? { kind: "literal", value: 0 };
    const max: PropValue = node.props["max"] ?? { kind: "literal", value: 100 };
    const { value: pct, deps } = this._bindings.tracked(() => this.computeFillPercentage(value, min, max, scope.env));
    this._host.updateElement(el, { style: { "--_fill-percentage": pct } });
    if (value.kind === "binding" || min.kind === "binding" || max.kind === "binding") {
      scope.sliderFills.push({ element: el, value, min, max, last: pct, deps });
    }
  }

  protected mountEvent(el: Element, name: string, handled: readonly EventBinding[], scope: Scope): void {
    this._host.listen(el, name, (event) => {
      const eventTable = eventTableOf(event);
      for (const { handler } of handled) {
        if (handler.kind === "ref") {
          this._bindings.runHandler(handler.name, eventTable);
        } else {
          const value = { kind: "value", value: eventTable } satisfies Argument;
          this._bindings.evaluate(handler.binding, { ...scope.env, event: value });
        }
      }
    });
  }
}
