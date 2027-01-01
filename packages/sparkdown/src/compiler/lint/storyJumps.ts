import type { SyntaxNode } from "@lezer/common";
import { nodeNameSet } from "../syntax/ruleNames";
import { lastFrom } from "./luauLintSupport";
import type { NameRange } from "./luauNames";

const TARGETS = nodeNameSet(["DivertTarget"]);
const LABELS = nodeNameSet(["LabelDeclarationName"]);
const FLOW_NAMES = nodeNameSet(["SceneDeclarationName", "BranchDeclarationName"]);
const TUNNELS = nodeNameSet(["Tunnel", "ArmTunnel"]);
const THREADS = nodeNameSet(["Thread"]);

export const JUMP_NODES: ReadonlySet<string> = new Set([...TARGETS, ...LABELS, ...FLOW_NAMES]);

interface Named {
  name: string;
  at: number;
}

interface Jump {
  path: readonly string[];
  at: number;
  returnsAt: number | undefined;
}

export interface StoryJumps {
  flowNames: readonly Named[];
  labels: readonly Named[];
  jumps: readonly Jump[];
}

const holderOf = ({ parent }: SyntaxNode): SyntaxNode | null => (parent?.name.endsWith("_content") ? parent.parent : parent);

function returnOf(target: SyntaxNode, divert: SyntaxNode): number | undefined {
  for (let after = target.nextSibling; after; after = after.nextSibling) {
    if (!TUNNELS.has(after.name)) continue;
    let whole: SyntaxNode = divert;
    while (TUNNELS.has(whole.name)) whole = holderOf(whole)!;
    return whole.to - 1;
  }
  return undefined;
}

export function readStoryJumps(nodes: readonly SyntaxNode[], text: string): StoryJumps {
  const flowNames: Named[] = [];
  const labels: Named[] = [];
  const jumps: Jump[] = [];
  for (const node of nodes) {
    const written = text.slice(node.from, node.to);
    if (FLOW_NAMES.has(node.name)) flowNames.push({ name: written, at: node.from });
    else if (LABELS.has(node.name)) labels.push({ name: written, at: node.from });
    else if (TARGETS.has(node.name)) {
      const divert = holderOf(node);
      if (!divert || THREADS.has(divert.name)) continue;
      const path = written.split("(")[0]!.split(/[.^]/).map((part) => part.trim());
      jumps.push({ path, at: node.from, returnsAt: returnOf(node, divert) });
    }
  }
  return { flowNames, labels, jumps };
}

interface Flow extends NameRange {
  name: string | undefined;
  labels: Named[];
  jumps: Jump[];
  scene: Flow[];
}

interface Targets {
  flows: readonly Flow[];
  labels: readonly Named[];
}

export interface ReachedPoint {
  scene: number;
  flow: number;
  offset: number;
  writers: readonly number[];
}

export interface JumpScope {
  isScene(name: string): boolean;
  isLocal(name: string, flow: number, at: number): boolean;
}

function flowsOf(ranges: readonly NameRange[], { flowNames, labels, jumps }: StoryJumps): Flow[] {
  const flows: Flow[] = [];
  let scene: Flow[] = [];
  for (const { from, to } of ranges) {
    if (scene.length === 0 || from >= scene[0]!.to) scene = [];
    const flow: Flow = { from, to, name: undefined, labels: [], jumps: [], scene };
    scene.push(flow);
    flows.push(flow);
  }
  const around = (at: number): Flow | undefined => {
    const last = lastFrom(flows, at);
    return [last, last?.scene[0]].find((flow) => flow && at < flow.to);
  };
  for (const { name, at } of flowNames) {
    const flow = around(at);
    if (flow) flow.name = name;
  }
  for (const label of labels) around(label.at)?.labels.push(label);
  for (const jump of jumps) around(jump.at)?.jumps.push(jump);
  return flows;
}

const withLabels = (branches: readonly Flow[], holders: readonly Flow[], labels: readonly Named[]): Targets => ({ flows: [...branches, ...holders], labels });

function targetsOf({ path, at }: Jump, { from, scene: [scene, ...branches] }: Flow, { isScene, isLocal }: JumpScope): Targets {
  const first = path[0]!;
  const name = path[path.length - 1];
  const around = path[path.length - 2];
  const all = [scene!, ...branches];
  if (!isLocal(first, from, at)) {
    const named = branches.filter((branch) => branch.name === name && (around === undefined || around === scene!.name));
    const holders = all.filter((flow) => (around === undefined || around === flow.name) && flow.labels.some((label) => label.name === name));
    if (named.length + holders.length > 0) return withLabels(named, holders, holders.flatMap(({ labels }) => labels.filter((label) => label.name === name)));
    if (isScene(first)) return withLabels([], [], []);
  }
  return withLabels(branches, scene!.labels.length > 0 ? [scene!] : [], all.flatMap(({ labels }) => labels));
}

function reachedFrom(start: Flow, targets: ReadonlyMap<Jump, Targets>): ReadonlySet<Flow> {
  const found = new Set([start]);
  for (const { jumps } of found) for (const jump of jumps) for (const next of targets.get(jump)!.flows) found.add(next);
  return found;
}

function pointsIn(scene: readonly Flow[], scope: JumpScope): ReachedPoint[] {
  const targets = new Map(scene.flatMap((flow) => flow.jumps.map((jump) => [jump, targetsOf(jump, flow, scope)] as const)));
  const reached = new Map(scene.map((flow) => [flow, reachedFrom(flow, targets)]));
  const points: ReachedPoint[] = [];
  const add = (flow: Flow, offset: number, writers: Iterable<Flow>) => points.push({ scene: scene[0]!.from, flow: flow.from, offset, writers: [...writers].map(({ from }) => from) });
  for (const flow of scene) {
    const others = scene.filter((other) => other !== flow);
    if (flow !== scene[0]) add(flow, flow.from, others);
    for (const jump of flow.jumps) {
      if (jump.returnsAt !== undefined) add(flow, jump.returnsAt, new Set(targets.get(jump)!.flows.flatMap((next) => [...reached.get(next)!])));
    }
    for (const label of flow.labels) {
      const sources = others.filter(({ jumps }) => jumps.some((jump) => targets.get(jump)!.labels.includes(label)));
      add(flow, label.at, others.filter((other) => sources.some((source) => reached.get(other)!.has(source))));
    }
  }
  return points.filter(({ writers }) => writers.length > 0);
}

export function reachedPoints(ranges: readonly NameRange[], story: StoryJumps, scope: JumpScope): ReachedPoint[] {
  return flowsOf(ranges, story).flatMap((flow) => (flow.scene[0] === flow && flow.scene.length + flow.labels.length > 1 ? pointsIn(flow.scene, scope) : []));
}
