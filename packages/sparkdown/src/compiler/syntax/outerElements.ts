import type {
  Binding,
  BodyNode,
  ComponentNode,
  ElementNode,
  EventBinding,
  ForNode,
  IfNode,
  MatchNode,
  PropValue,
} from "../types/sparkleTypes";

import { isBuiltInLineKind, isContent, kindOf } from "./contentKinds";

type Components = Readonly<Record<string, ComponentNode | undefined>>;

const CALLER_PREFIX = "^";

const EVENT_PARAM = "event";

const callerName = (name: string): string => `${CALLER_PREFIX}${name}`;

export const writtenParam = (name: string): string => name.replace(/^\^+/, "");

const fromCaller = (binding: Binding, own?: string): Binding =>
  binding.params?.length
    ? { ...binding, params: binding.params.map((name) => (name === own ? name : callerName(name))) }
    : binding;

const propFromCaller = (prop: PropValue): PropValue => {
  switch (prop.kind) {
    case "literal":
      return prop;
    case "binding":
      return { kind: "binding", binding: fromCaller(prop.binding) };
    case "content":
      return {
        kind: "content",
        content: prop.content.map((part) =>
          part.kind === "binding" ? { kind: "binding", binding: fromCaller(part.binding) } : part,
        ),
      };
  }
};

const eventFromCaller = (event: EventBinding): EventBinding =>
  event.handler.kind === "ref"
    ? event
    : { ...event, handler: { ...event.handler, binding: fromCaller(event.handler.binding, EVENT_PARAM) } };

const paramsOf = (prop: PropValue): readonly string[] => {
  switch (prop.kind) {
    case "literal":
      return [];
    case "binding":
      return prop.binding.params ?? [];
    case "content":
      return prop.content.flatMap((part) => (part.kind === "binding" ? (part.binding.params ?? []) : []));
  }
};

const eventParamsOf = ({ handler }: EventBinding): readonly string[] =>
  handler.kind === "ref" ? [] : (handler.binding.params ?? []).filter((name) => name !== EVENT_PARAM);

const callerParams = new WeakMap<ElementNode, readonly string[]>();

const callerParamsOf = (use: ElementNode): readonly string[] => {
  let params = callerParams.get(use);
  if (!params) {
    params = [...new Set([...Object.values(use.props).flatMap(paramsOf), ...use.events.flatMap(eventParamsOf)])];
    callerParams.set(use, params);
  }
  return params;
};

export function bindCallerParams(
  use: ElementNode,
  caller: Readonly<Record<string, unknown>>,
  bind: (name: string, value: unknown) => void,
): void {
  for (const name of callerParamsOf(use)) {
    if (Object.hasOwn(caller, name)) {
      bind(callerName(name), caller[name]);
    }
  }
}

export function controlFlowBodies(node: IfNode | MatchNode | ForNode): (readonly BodyNode[] | undefined)[] {
  switch (node.kind) {
    case "if":
      return [...node.branches.map((b) => b.children), node.else];
    case "match":
      return [...node.cases.map((c) => c.children), node.else];
    case "for":
      return [node.children, node.else];
  }
}

const shownAtOnce = (nodes: readonly BodyNode[] | undefined): number =>
  (nodes ?? []).reduce((count, node) => {
    switch (node.kind) {
      case "element":
        return count + 1;
      case "if":
      case "match":
      case "for":
        return count + Math.max(...controlFlowBodies(node).map(shownAtOnce));
      default:
        return count;
    }
  }, 0);

function dressed(nodes: readonly BodyNode[], dress: (node: ElementNode) => ElementNode): BodyNode[] {
  const inside = (children: readonly BodyNode[]) => dressed(children, dress);
  return nodes.map((node) => {
    switch (node.kind) {
      case "element":
        return dress(node);
      case "if":
        return {
          ...node,
          branches: node.branches.map((branch) => ({ ...branch, children: inside(branch.children) })),
          ...(node.else ? { else: inside(node.else) } : {}),
        };
      case "match":
        return {
          ...node,
          cases: node.cases.map((entry) => ({ ...entry, children: inside(entry.children) })),
          ...(node.else ? { else: inside(node.else) } : {}),
        };
      case "for":
        return { ...node, children: inside(node.children), ...(node.else ? { else: inside(node.else) } : {}) };
      default:
        return node;
    }
  });
}

const propsWith = (own: ElementNode["props"], use: ElementNode["props"]): ElementNode["props"] =>
  Object.fromEntries([
    ...Object.entries(own).filter(([name]) => !Object.hasOwn(use, name)),
    ...Object.entries(use).map(([name, prop]) => [name, propFromCaller(prop)] as const),
  ]);

const componentNames = new WeakMap<ElementNode, ReadonlySet<string>>();

const writtenClasses = (node: ElementNode): string[] => {
  const given = componentNames.get(node);
  const classes = node.classes ?? [];
  return given ? classes.filter((name) => !given.has(name)) : classes;
};

export const carriesComponentName = (node: ElementNode): boolean => Boolean(componentNames.get(node)?.size);

const nameOf = (node: ElementNode, around: string | undefined, isShown: (name: string) => boolean): string => {
  const kind = kindOf(node, around);
  return isContent(node)
    ? (kind ?? node.tag)
    : [...[node.tag, ...writtenClasses(node)].filter(isShown), ...(kind ? [kind] : [])].join(" ");
};

export const writtenName = (node: ElementNode, around?: string): string => nameOf(node, around, () => true);

const takesLineByName = (name: string): boolean => !isBuiltInLineKind(name);

export const lineName = (node: ElementNode, around?: string): string => nameOf(node, around, takesLineByName);

export const ownNames = (node: ElementNode): string[] =>
  isContent(node) ? [] : [node.tag, node.name, ...writtenClasses(node)].filter((name): name is string => Boolean(name));

export const lineNames = (node: ElementNode, around?: string): string[] => {
  const kind = kindOf(node, around);
  const names = ownNames(node).filter(takesLineByName);
  return kind ? [...names, kind] : names;
};

function dressedBody(component: ComponentNode, use?: ElementNode): BodyNode[] {
  const applies = use !== undefined && shownAtOnce(component.children) === 1;
  const events = applies ? use.events.map(eventFromCaller) : [];
  const given = [component.name, ...((use && componentNames.get(use)) ?? [])];
  return dressed(component.children, (node) => {
    const written = [...node.classes, ...(use ? writtenClasses(use) : [])];
    const element = {
      ...node,
      classes: [...new Set([...node.classes, component.name, ...(use?.classes ?? [])])],
      props: applies ? propsWith(node.props, use.props) : node.props,
      events: [...node.events, ...events],
    };
    componentNames.set(element, new Set(given.filter((name) => !written.includes(name))));
    return element;
  });
}

const namedBodies = new WeakMap<ComponentNode, BodyNode[]>();

const usedBodies = new WeakMap<ElementNode, WeakMap<ComponentNode, BodyNode[]>>();

const writesNothing = (use: ElementNode): boolean =>
  use.classes.length === 0 && use.events.length === 0 && Object.keys(use.props).length === 0;

export function componentBody(component: ComponentNode, use?: ElementNode): BodyNode[] {
  const plain = !use || writesNothing(use);
  let bodies = namedBodies;
  if (!plain) {
    bodies = usedBodies.get(use) ?? new WeakMap();
    usedBodies.set(use, bodies);
  }
  let body = bodies.get(component);
  if (!body) {
    body = dressedBody(component, plain ? undefined : use);
    bodies.set(component, body);
  }
  return body;
}

export interface OuterMiss {
  name: string;
  reach: "several" | "none";
}

export interface OuterElements {
  reached: readonly ElementNode[];
  misses: readonly OuterMiss[];
}

export function outerElements(
  component: ComponentNode,
  components: Components,
  within: readonly string[] = [component.name],
): OuterElements {
  const { name, children } = component;
  if (shownAtOnce(children) > 1) {
    return { reached: [], misses: [{ name, reach: "several" }] };
  }
  const reached: ElementNode[] = [];
  const misses: OuterMiss[] = [];
  const element = (node: ElementNode): void => {
    const inner = Object.hasOwn(components, node.tag) ? components[node.tag] : undefined;
    if (!inner) {
      reached.push(node);
    } else if (!within.includes(node.tag)) {
      const found = outerElements(inner, components, [...within, node.tag]);
      reached.push(...found.reached);
      misses.push(
        ...(found.reached.length > 0
          ? found.misses
          : [{ name: node.tag, reach: found.misses.some(({ reach }) => reach === "several") ? "several" : "none" } as const]),
      );
    }
  };
  const list = (nodes: readonly BodyNode[]): void => {
    const own = nodes.find((node) => node.kind === "element");
    const bodies = nodes.flatMap((node) =>
      node.kind === "if" || node.kind === "match" || node.kind === "for" ? controlFlowBodies(node) : [],
    );
    if (own) {
      element(own);
    } else if (bodies.length > 0) {
      bodies.forEach((body) => list(body ?? []));
    } else if (nodes.length > 0) {
      misses.push({ name, reach: "none" });
    }
  };
  list(children);
  return reached.length + misses.length > 0 ? { reached, misses } : { reached, misses: [{ name, reach: "none" }] };
}
