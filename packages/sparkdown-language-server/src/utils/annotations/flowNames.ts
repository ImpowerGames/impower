import { type Reference } from "@impower/sparkdown/src/compiler/documents";
import { type SparkdownLanguageServerWorkspace } from "../../classes/SparkdownLanguageServerWorkspace";
import { walkReferences, type ReferencesWorkspace } from "./walkReferences";

interface Flow {
  path: readonly string[];
  flows: Map<string, Flow>;
  labels: Set<string>;
}

type FoundPath = { path: readonly string[]; flow?: Flow };

const newFlow = (path: readonly string[]): Flow => ({ path, flows: new Map(), labels: new Set() });

const nestedFlow = (parent: Flow, name: string): Flow => {
  let flow = parent.flows.get(name);
  if (!flow) {
    flow = newFlow([...parent.path, name]);
    parent.flows.set(name, flow);
  }
  return flow;
};

const labelIn = (flow: Flow, name: string): FoundPath | undefined =>
  flow.labels.has(name) ? { path: [...flow.path, name] } : undefined;

const nameIn = (flow: Flow, name: string): FoundPath | undefined => {
  const nested = flow.flows.get(name);
  const own = labelIn(flow, name) ?? (nested && { path: nested.path, flow: nested });
  if (own || !flow.path.length) {
    return own;
  }
  for (const branch of flow.flows.values()) {
    const label = labelIn(branch, name);
    if (label) {
      return label;
    }
  }
  return undefined;
};

const firstNameFrom = (flows: readonly Flow[], name: string): FoundPath | undefined => {
  for (const flow of flows.toReversed()) {
    const found = flow.path.at(-1) === name ? { path: flow.path, flow } : nameIn(flow, name);
    if (found) {
      return found;
    }
  }
  return undefined;
};

const readsFlowNames = (reference: Reference): boolean =>
  !reference.declaration &&
  (reference.usage === "divert" || reference.root !== undefined || !!reference.symbolIds?.[0]?.startsWith("."));

export const flowNames = (workspace: ReferencesWorkspace & Pick<SparkdownLanguageServerWorkspace, "uris">) => {
  const story = newFlow([]);
  const flowAt = (path: readonly string[]) => path.reduce(nestedFlow, story);
  for (const uri of workspace.uris()) {
    walkReferences(workspace, uri, (r, path) => {
      const { declaration } = r.value!.type;
      if (declaration !== "scene" && declaration !== "branch" && declaration !== "label") {
        return;
      }
      const name = workspace.document(uri)!.read(r.from, r.to);
      const parent = flowAt(path);
      if (declaration === "label") {
        parent.labels.add(name);
      } else {
        nestedFlow(parent, name);
      }
    });
  }

  return (reference: Reference, path: readonly string[]): string | undefined => {
    if (!readsFlowNames(reference)) {
      return undefined;
    }
    const [first, ...rest] = (reference.symbolIds?.[0] ?? "").split(".").filter((part) => /^[^\d^]/u.test(part));
    if (first === undefined) {
      return undefined;
    }
    let found = firstNameFrom([story, ...path.map((_, i) => flowAt(path.slice(0, i + 1)))], first);
    for (const name of rest) {
      found = found?.flow && nameIn(found.flow, name);
    }
    return found?.path.join(".");
  };
};
