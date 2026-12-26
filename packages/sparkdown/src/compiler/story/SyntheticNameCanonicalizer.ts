import { Choice } from "../../inkjs/compiler/Parser/ParsedHierarchy/Choice";
import { FlowBase } from "../../inkjs/compiler/Parser/ParsedHierarchy/Flow/FlowBase";
import { Identifier } from "../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import type { ParsedObject } from "../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { Statement } from "../../inkjs/compiler/Parser/ParsedHierarchy/Statement";
import { Story } from "../../inkjs/compiler/Parser/ParsedHierarchy/Story";
import { NUMBERED_SYNTHETIC_NAME } from "../../program/ProgramSymbols";
import { noteResolved } from "../../program/StatementWatch";
import { ContinuationGroup } from "../lower/display/displayCall";
import {
  IDENTIFIER_FIELDS,
  NAME_STRING_FIELDS,
} from "../lower/memo/syntheticNameFields";
import { parsedChildren } from "../lower/weave/parsedChildren";

const RAW_SYNTH =
  /^(?:__anon_fn_|__define_fn_|__mcall_|__forIdx_|__forStop_|__forStep_|__pa_base_|__pa_key_)\w*\$\d+$|^(?:__for_|__forIn_|__while_|__repeat_)\w*\$\d+_[A-Za-z]+$|^__mt_\w*\$\d+_\d+$/;
const SYNTH = new RegExp(
  `${NUMBERED_SYNTHETIC_NAME.source}|${RAW_SYNTH.source}`,
);

interface Place {
  scope: string;
  owner: string;
}

interface CollectedSyntheticSites {
  blockOf: (obj: ParsedObject) => object | undefined;
  owners: Map<object, string>;
  remap: Map<string, string>;
  groupRemap: Map<string, string>;
  nameScope: Map<string, string>;
  groupScope: Map<string, string>;
  matchedIds: Array<{ id: Identifier; holder: ParsedObject; key: string }>;
  seenIds: Set<Identifier>;
  matchedStrings: Array<{ node: any; field: string; name: string; key: string }>;
  seenStrings: Map<object, Set<string>>;
  flowsToRekey: FlowBase[];
  matchedGroups: Array<{ group: ContinuationGroup; key: string }>;
  seenGroups: Set<ContinuationGroup>;
  matchedUuids: Array<{ node: Statement | Choice; next: string }>;
  seenUuids: Set<Statement | Choice>;
  changed: boolean;
}

function noteScope(
  scopes: Map<string, string>,
  key: string,
  scope: string,
): void {
  const was = scopes.get(key);
  if (scope === `>${key}`) {
    return;
  }
  if (was === undefined || (was[0] === ">" && scope[0] === "=")) {
    scopes.set(key, scope);
  }
}

const keyIn = (owner: string, name: string): string => `${owner}:${name}`;

const nameOfKey = (key: string): string => key.slice(key.indexOf(":") + 1);

function considerName(
  sites: CollectedSyntheticSites,
  name: string,
  { scope, owner }: Place,
): string {
  const key = keyIn(owner, name);
  if (!sites.remap.has(key)) {
    sites.remap.set(key, "");
  }
  noteScope(sites.nameScope, key, scope);
  return key;
}

function considerId(
  sites: CollectedSyntheticSites,
  id: Identifier,
  holder: ParsedObject,
  place: Place,
): void {
  const name = id.name;
  if (name && SYNTH.test(name) && !sites.seenIds.has(id)) {
    sites.seenIds.add(id);
    sites.matchedIds.push({ id, holder, key: considerName(sites, name, place) });
  }
}

function collectNodeIdentifiers(
  sites: CollectedSyntheticSites,
  node: ParsedObject,
  place: Place,
): boolean {
  let found = false;
  for (const field of IDENTIFIER_FIELDS) {
    const val = (node as any)[field];
    if (val instanceof Identifier) {
      if (val.name && SYNTH.test(val.name)) found = true;
      considerId(sites, val, node, place);
    } else if (Array.isArray(val)) {
      for (const el of val) {
        if (el instanceof Identifier) {
          if (el.name && SYNTH.test(el.name)) found = true;
          considerId(sites, el, node, place);
        }
      }
    }
  }
  return found;
}

function collectNodeStrings(
  sites: CollectedSyntheticSites,
  node: ParsedObject,
  place: Place,
): boolean {
  let found = false;
  for (const field of NAME_STRING_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(node, field)) {
      continue;
    }
    const v = (node as any)[field];
    if (typeof v === "string" && SYNTH.test(v)) {
      found = true;
      let fields = sites.seenStrings.get(node);
      if (!fields) {
        fields = new Set();
        sites.seenStrings.set(node, fields);
      }
      if (!fields.has(field)) {
        fields.add(field);
        const key = considerName(sites, v, place);
        sites.matchedStrings.push({ node, field, name: v, key });
      }
    }
  }
  return found;
}

function resolveFlowScope(
  nameScope: ReadonlyMap<string, string>,
  scope: string | undefined,
  seen = new Set<string>(),
): string {
  if (scope === undefined) return "";
  if (scope[0] === "=") return scope.slice(1);
  const key = scope.slice(1);
  if (seen.has(key)) return "";
  seen.add(key);
  return resolveFlowScope(nameScope, nameScope.get(key), seen);
}

function assignRemapNames(sites: CollectedSyntheticSites): void {
  const ordinals = new Map<string, number>();
  const numbered = (family: string, flow: string): string => {
    const key = `${family}$${flow}`;
    const n = ordinals.get(key) ?? 0;
    ordinals.set(key, n + 1);
    return `${key}$${n}`;
  };
  for (const key of sites.remap.keys()) {
    const next = numbered(
      "__synth",
      resolveFlowScope(sites.nameScope, sites.nameScope.get(key)),
    );
    sites.remap.set(key, next);
    if (next !== nameOfKey(key)) sites.changed = true;
  }
  for (const key of sites.groupRemap.keys()) {
    const next = numbered(
      "__group",
      resolveFlowScope(sites.nameScope, sites.groupScope.get(key)),
    );
    sites.groupRemap.set(key, next);
    if (next !== nameOfKey(key)) sites.changed = true;
  }
}

function subFlowsOf(flow: FlowBase): FlowBase[] {
  const named = new Set(flow._subFlowsByName.values());
  const held = flow.content.filter(
    (child): child is FlowBase =>
      child instanceof FlowBase &&
      (named.has(child) || SYNTH.test(child.identifier?.name ?? "")),
  );
  return [...new Set([...held, ...named])];
}

function rekeyFlows(
  flowsToRekey: readonly FlowBase[],
  undo: (() => void)[] | undefined,
): void {
  for (const flow of flowsToRekey) {
    const subFlows = flow._subFlowsByName;
    const declarations = flow.variableDeclarations;
    undo?.push(() => {
      flow._subFlowsByName = subFlows;
      flow.variableDeclarations = declarations;
    });
    const next = flow.subFlowTable();
    for (const sub of subFlowsOf(flow)) {
      const nm = sub.identifier?.name;
      if (nm) {
        next.set(nm, sub);
      }
    }
    flow._subFlowsByName = next;
    if ([...flow.variableDeclarations.keys()].some((k) => SYNTH.test(k))) {
      const decls = FlowBase.declarationTable();
      for (const [key, decl] of flow.variableDeclarations) {
        decls.set(SYNTH.test(key) ? (decl.variableName ?? key) : key, decl);
      }
      flow.variableDeclarations = decls;
    }
  }
}

export class SyntheticNameCanonicalizer {
  protected _synthFreeSubtrees = new WeakMap<object, number>();
  protected _renamedNames: ParsedObject[] = [];
  protected _namesRolledBack: ParsedObject[] = [];
  protected _remapLastRun: ReadonlyMap<string, string> = new Map();

  get renamedNamesLastRun(): readonly ParsedObject[] {
    return this._renamedNames;
  }

  get syntheticNamesLastRun(): ReadonlyMap<string, string> {
    return new Map(
      [...this._remapLastRun].map(([key, next]) => [nameOfKey(key), next]),
    );
  }

  get rolledBackNames(): ParsedObject[] {
    return this._namesRolledBack;
  }

  seedRenamedNames(): ParsedObject[] {
    return this._namesRolledBack.slice();
  }

  commitRenamedNames(renamedNames: ParsedObject[]): void {
    this._renamedNames = renamedNames;
    this._namesRolledBack = [];
  }

  isSynthFree(obj: ParsedObject): boolean {
    for (let at: ParsedObject | null = obj; at; at = at.parent) {
      const marked = this._synthFreeSubtrees.get(at);
      if (marked !== undefined && marked === (at.content?.length ?? 0)) {
        return true;
      }
    }
    return false;
  }

  canonicalize(
    root: ParsedObject,
    commit: boolean,
    renamedNames: ParsedObject[],
    blockOf: (obj: ParsedObject) => object | undefined,
    previewUndo?: (() => void)[],
  ): void {
    const sites: CollectedSyntheticSites = {
      blockOf,
      owners: new Map(),
      remap: new Map(),
      groupRemap: new Map(),
      nameScope: new Map(),
      groupScope: new Map(),
      matchedIds: [],
      seenIds: new Set(),
      matchedStrings: [],
      seenStrings: new Map(),
      flowsToRekey: [],
      matchedGroups: [],
      seenGroups: new Set(),
      matchedUuids: [],
      seenUuids: new Set(),
      changed: false,
    };
    this.collectTree(sites, root, { scope: "=", owner: "" }, commit);
    assignRemapNames(sites);
    const lastRun = this._remapLastRun;
    previewUndo?.push(() => {
      this._remapLastRun = lastRun;
    });
    this._remapLastRun = sites.remap;
    if (!sites.changed) {
      return;
    }
    this.applyRenames(sites, renamedNames, previewUndo);
    rekeyFlows(sites.flowsToRekey, previewUndo);
  }

  protected ownerFor(
    sites: CollectedSyntheticSites,
    node: ParsedObject,
    outer: string,
  ): string {
    const block = sites.blockOf(node);
    if (!block) {
      return outer;
    }
    let owner = sites.owners.get(block);
    if (owner === undefined) {
      owner = `${sites.owners.size}`;
      sites.owners.set(block, owner);
    }
    return owner;
  }

  protected flowScopeFor(node: ParsedObject, { scope: outer, owner }: Place): string {
    if (node instanceof FlowBase && node.parent instanceof Story) {
      const name = node.identifier?.name ?? "";
      return SYNTH.test(name)
        ? `>${keyIn(owner, name)}`
        : name.includes("$")
          ? "="
          : `=${name}`;
    }
    return outer;
  }

  protected collectSpecialNodes(
    sites: CollectedSyntheticSites,
    node: ParsedObject,
    { scope, owner }: Place,
  ): boolean {
    let found = false;
    if (node instanceof ContinuationGroup) {
      found = true;
      if (!sites.seenGroups.has(node)) {
        sites.seenGroups.add(node);
        const key = keyIn(owner, node.text);
        if (!sites.groupRemap.has(key)) sites.groupRemap.set(key, "");
        noteScope(sites.groupScope, key, scope);
        sites.matchedGroups.push({ group: node, key });
      }
    }
    if (
      (node instanceof Statement || node instanceof Choice) &&
      node.uuid &&
      !sites.seenUuids.has(node)
    ) {
      found = true;
      sites.seenUuids.add(node);
      const next = `${sites.seenUuids.size - 1}`;
      if (next !== node.uuid) sites.changed = true;
      sites.matchedUuids.push({ node, next });
    }
    if (
      node instanceof FlowBase &&
      (node._subFlowsByName.size > 0 || node.variableDeclarations.size > 0)
    ) {
      sites.flowsToRekey.push(node);
    }
    return found;
  }

  protected collectTree(
    sites: CollectedSyntheticSites,
    node: ParsedObject,
    outer: Place,
    commit: boolean,
  ): boolean {
    const markedLength = this._synthFreeSubtrees.get(node);
    if (
      markedLength !== undefined &&
      markedLength === (node.content?.length ?? 0)
    ) {
      return false;
    }
    const owner = this.ownerFor(sites, node, outer.owner);
    const place = { scope: this.flowScopeFor(node, { scope: outer.scope, owner }), owner };
    let found = collectNodeIdentifiers(sites, node, place);
    if (collectNodeStrings(sites, node, place)) found = true;
    if (this.collectSpecialNodes(sites, node, place)) found = true;
    for (const child of parsedChildren(node)) {
      if (this.collectTree(sites, child, place, commit)) found = true;
    }
    if (!found && commit) {
      this._synthFreeSubtrees.set(node, node.content?.length ?? 0);
    }
    return found;
  }

  protected applyRenames(
    sites: CollectedSyntheticSites,
    renamedNames: ParsedObject[],
    undo: (() => void)[] | undefined,
  ): void {
    for (const { id, holder, key } of sites.matchedIds) {
      const next = sites.remap.get(key)!;
      if (next !== id.name) {
        renamedNames.push(holder);
        const was = id.name;
        undo?.push(() => {
          id.name = was;
          this._namesRolledBack.push(holder);
        });
        id.name = next;
      }
    }
    for (const { node, field, name, key } of sites.matchedStrings) {
      const next = sites.remap.get(key)!;
      if (next !== name) {
        renamedNames.push(node);
        undo?.push(() => {
          node[field] = name;
          this._namesRolledBack.push(node);
        });
        node[field] = next;
      }
    }
    for (const { group, key } of sites.matchedGroups) {
      const next = sites.groupRemap.get(key)!;
      if (next !== group.text) {
        const was = group.text;
        undo?.push(() => {
          group.text = was;
          noteResolved(group);
        });
        group.text = next;
        noteResolved(group);
      }
    }
    for (const { node, next } of sites.matchedUuids) {
      if (next !== node.uuid) {
        const was = node.uuid;
        undo?.push(() => {
          node.uuid = was;
        });
        node.uuid = next;
      }
    }
  }
}
