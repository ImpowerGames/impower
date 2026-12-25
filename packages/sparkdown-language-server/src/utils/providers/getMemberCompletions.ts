import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import {
  amendModeOf,
  amendRejection,
  ASSET_TYPES,
  assignmentValues,
  containerValueNodes,
  defineKindNode,
  defineMemberContent,
  defineOfMemberContent,
  defineParentNode,
  EXPLICIT,
  innermostNodeAt,
  isCommentNode,
  isDefineMember,
  isDefineMemberContent,
  isDefineMethodCall,
  isExplicitRuleName,
  isLuauFile,
  isTrivia,
  LOCAL_SCOPE_NODES,
  LocalBindings,
  nodeNameSet,
  ownAssignmentOperation,
  parenKeyText,
  propertyNameNode,
  REASSIGNMENT_NAMES,
  RESERVED,
  topLevelNodes,
  valueListAssignmentName,
  VARIABLE_DEFINITION_NAMES,
  writtenKeyNode,
} from "@impower/sparkdown/src/compiler/syntax";
import {
  bodyDeclarationsOf,
  LuauDocumentCache,
  readLuauNamePath,
  readLuauStringKey,
  readLuauValueShape,
  readLuauWrites,
  type LuauNamePath,
  type LuauValueShape,
} from "@impower/sparkdown/src/compiler/typecheck";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { CompletionItemKind, type CompletionItem } from "vscode-languageserver";
import { type AnnotatedScript } from "../annotations/getDeclarationScopes";
import { standardLibraryMembers } from "./standardLibraryCompletions";
import { holdsCode, stringPartNodeAt } from "./defineValueAt";

type Quote = '"' | "'";

type Read = (from: number, to: number) => string;

interface MemberSite {
  receiver: LuauNamePath | null;
  operator: "." | ":" | Quote;
  from: number;
  to: number;
}

export interface MemberCompletions {
  items: CompletionItem[];
  library: CompletionItem[];
  globalName?: string;
  globalPath?: string;
  typed?: string;
  fieldNames?: ReadonlySet<string>;
}

interface Script {
  tree: Tree;
  text: string;
  bindings: LocalBindings;
  cache: LuauDocumentCache;
}

interface Place {
  script: Script;
  name: string;
  binding: number | null;
  keys: string[];
}

interface PlacedWrite {
  keys: string[];
  value: () => LuauValueShape | undefined;
  define?: DefineBlock;
}

interface DefineBlock {
  mode: ReturnType<typeof amendModeOf>;
  parents: Place[];
}

interface ScriptWrite extends PlacedWrite {
  script: Script;
}

type Field = "function" | "data" | "unknown";

const MAX_PLACES = 256;

const FUNCTION: LuauValueShape = { kind: "function" };

const MEMBER_BEFORE = /([.:])\s*([A-Za-z_0-9]*)$/;

const WORD_AFTER = /^[A-Za-z_0-9]*/;

const PLAIN_FIELD = /^[A-Za-z_][A-Za-z_0-9]*$/;

const METHOD_COLON = /:(?=\s*\w+\s*$)/;

const ROOT_NAMES: ReadonlySet<string> = new Set([...LOCAL_SCOPE_NODES.rootNames, "LuauSelfKeyword"]);

const DEFINE_NAMES: ReadonlySet<string> = new Set(["LuauDefineName", "LuauDefineKindName", "LuauDefineParentName"]);

const ESCAPED_IN_QUOTES = /[\\{}\r\n]/;

const READS_ONLY: ReadonlySet<string> = nodeNameSet(["LuauParenthetical", "LuauTypeofFunction", "LuauFunctionBody"]);

const CLOSED_SCOPES: ReadonlySet<string> = new Set(["LuauFunctionDefinition", "LuauDefine"]);

const FUNCTIONS: ReadonlySet<string> = new Set(["LuauFunctionDefinition", "LuauMethodDefinition"]);

const ASSET_KINDS: ReadonlySet<string> = new Set(ASSET_TYPES);

const CONTINUES: ReadonlySet<string> = nodeNameSet([
  "LuauChainedPropertyAccess",
  "LuauLineContinuation",
  "LuauIndexerLineContinuation",
]);

const TYPED_NAMES: ReadonlySet<string> = new Set([
  ...VARIABLE_DEFINITION_NAMES,
  ...LOCAL_SCOPE_NODES.forConditions,
  ...nodeNameSet([
    "LuauVariableAssignment",
    "LuauFunctionParameters",
    "LuauTypeTableStruct",
    "LuauTypeNamedFunctionParameter",
  ]),
]);

const CALLEES: ReadonlySet<string> = new Set([
  ...CONTINUES,
  ...nodeNameSet([
    "LuauAccessPath",
    "LuauChainedFunctionCall",
    "LuauGenericsInstantiation",
    "LuauNewExpression",
    "LuauParenthetical",
  ]),
]);

const LITERAL = /^Luau(?:Table|\w*String)$/;

const DOTTED_NAMES: ReadonlySet<string> = new Set(["LuauTypeName", "LuauDefineKindPrefix"]);

const ASSIGNMENTS: ReadonlySet<string> = new Set([...VARIABLE_DEFINITION_NAMES, ...REASSIGNMENT_NAMES]);

const significantChild = (node: SyntaxNode | null | undefined, last = false): SyntaxNode | null => {
  let child = last ? node?.lastChild : node?.firstChild;
  while (child && isTrivia(child)) child = last ? child.prevSibling : child.nextSibling;
  return child ?? null;
};

const codeEndBefore = (tree: Tree, at: number, read: Read): number => {
  const from = Math.max(0, at - 256);
  const end = from + read(from, at).trimEnd().length;
  for (let node: SyntaxNode | null = tree.resolveInner(end, -1); node; node = node.parent) {
    if (isCommentNode(node) && node.from < end) return codeEndBefore(tree, node.from, read);
  }
  return end;
};

const givesType = (node: SyntaxNode): boolean => {
  if (!TYPED_NAMES.has(node.parent?.name.replace(/_content$/, "") ?? "")) return false;
  const holder = node.parent!.parent;
  if (holder && valueListAssignmentName(holder)) return false;
  for (let sibling = node.prevSibling; sibling; sibling = sibling.prevSibling) {
    if (sibling.name === "LuauInKeyword" || isExplicitRuleName(sibling.name, "LuauAssignmentOperation")) return false;
    if (isExplicitRuleName(sibling.name, "LuauVariableAssignment") && ownAssignmentOperation(sibling)) return false;
  }
  return true;
};

const isCallArguments = (tree: Tree, list: SyntaxNode, read: Read): boolean => {
  const end = codeEndBefore(tree, list.from, read);
  if (list.name === "LuauParenthetical" && read(end, list.from).includes("\n")) return false;
  let literal: SyntaxNode | null = null;
  for (let node: SyntaxNode | null = tree.resolveInner(end, -1); node && node.to <= list.from; node = node.parent) {
    if (CALLEES.has(node.name)) return true;
    if (LITERAL.test(node.name)) literal ??= node;
  }
  return !!literal && isCallArguments(tree, literal, read);
};

const accessPathAround = (name: SyntaxNode): SyntaxNode | null => {
  for (let node: SyntaxNode | null = name; node; node = node.parent) {
    if (isExplicitRuleName(node.name, "LuauAccessPath")) return node;
    if (isExplicitRuleName(node.name, "LuauVariableAssignment")) return null;
  }
  return null;
};

const expressionBefore = (tree: Tree, at: number, read: Read): SyntaxNode | null => {
  const end = codeEndBefore(tree, at, read);
  for (let node: SyntaxNode | null = tree.resolveInner(end, -1); node; node = node.parent) {
    if (CONTINUES.has(node.name)) return node.from < at ? expressionBefore(tree, node.from, read) : null;
    if (node.name === "LuauParenthetical" && read(end, node.to).trim() === "") return node;
    if (isExplicitRuleName(node.name, "LuauAccessPath")) return node;
    if (isExplicitRuleName(node.name, "LuauVariableAssignment")) return valueListAssignmentName(node);
  }
  return null;
};

const readReceiver = (tree: Tree, end: number, read: Read): LuauNamePath | null => {
  const expression = expressionBefore(tree, end, read);
  if (!expression || expression.parent?.name === "LuauFunctionDefinition_content") return null;
  if (expression.name === "LuauParenthetical" && isCallArguments(tree, expression, read)) return null;
  return readLuauNamePath(read(expression.from, end), expression.from);
};

const readsMember = (operator: SyntaxNode): boolean => {
  const dangling = operator.name.startsWith("LuauDanglingAccessor");
  for (let node: SyntaxNode | null = operator; node; node = node.parent) {
    if (!dangling && DOTTED_NAMES.has(node.name)) return false;
    if (isExplicitRuleName(node.name, "LuauTypeAnnotationOperation")) return !givesType(node);
    if (isExplicitRuleName(node.name, "LuauAccessPart")) {
      const line = node.parent?.parent;
      return !line || !CONTINUES.has(line.name) || !givesType(line);
    }
  }
  return dangling || operator.name === "LuauAccessorOperator";
};

export const isMemberOperator = (tree: Tree, from: number): boolean => {
  const operator = tree.resolveInner(from, 1);
  return operator.from === from && readsMember(operator);
};

const quotedIndexSite = (tree: Tree, offset: number, read: Read): MemberSite | null => {
  const string = stringPartNodeAt(tree, offset);
  const node = string?.node;
  if (string?.part !== "text" || !node || holdsCode(node)) return null;
  const content = node.parent;
  if (content?.name !== "LuauPropertyIndexer_content") return null;
  const quote = read(node.from, node.from + 1);
  if (quote !== '"' && quote !== "'") return null;
  if (significantChild(content)?.from !== node.from || significantChild(content, true)?.to !== node.to) return null;
  const end = node.getChild(`${node.name}_end`);
  return {
    receiver: readReceiver(tree, content.parent!.from, read),
    operator: quote,
    from: node.from + 1,
    to: end && end.from < end.to && read(end.from, end.to) === quote ? end.from : offset,
  };
};

const continuesOnNextLine = (operator: SyntaxNode, offset: number, luauFile: boolean): boolean => {
  for (let node: SyntaxNode | null = operator; node; node = node.parent) {
    if (FUNCTIONS.has(node.name)) return node.to >= offset;
    if (EXPLICIT.has(node.name) || node.name === "LuauDefine") return false;
  }
  return luauFile;
};

const memberSiteAt = (tree: Tree, offset: number, read: Read, luauFile: boolean): MemberSite | null => {
  const quoted = quotedIndexSite(tree, offset, read);
  if (quoted) return quoted;
  if (stringPartNodeAt(tree, offset)?.part === "text") return null;
  const member = MEMBER_BEFORE.exec(read(Math.max(0, offset - 256), offset));
  if (!member) return null;
  const operatorFrom = offset - member[0].length;
  if (!isMemberOperator(tree, operatorFrom)) return null;
  const operator = tree.resolveInner(operatorFrom, 1);
  const from = offset - member[2]!.length;
  const to = offset + WORD_AFTER.exec(read(offset, offset + 256))![0].length;
  if (member[0].includes("\n") && (RESERVED.has(read(from, to)) || !continuesOnNextLine(operator, offset, luauFile))) return null;
  return { receiver: readReceiver(tree, operatorFrom, read), operator: member[1] as "." | ":", from, to };
};

const holdsAssignment = (node: SyntaxNode | null, step: "prevSibling" | "nextSibling"): boolean => {
  for (let sibling = node; sibling && sibling.name !== "LuauSemicolonSeparator"; sibling = sibling[step]) {
    if (isExplicitRuleName(sibling.name, "LuauAssignmentOperation")) return true;
  }
  return false;
};

const statementAssigning = (name: SyntaxNode, path: SyntaxNode | null): SyntaxNode | null => {
  if (path && holdsAssignment(path.prevSibling, "prevSibling")) return null;
  for (let node: SyntaxNode | null = path ? path.parent : name; node; node = node.parent) {
    if (READS_ONLY.has(node.name) || isExplicitRuleName(node.name, "LuauAccessPath")) return null;
    if (EXPLICIT.has(node.name)) return holdsAssignment(path, "nextSibling") ? node : null;
    if (ASSIGNMENTS.has(node.name) || node.name === "LuauFunctionDefinition") return node;
    if (isExplicitRuleName(node.name, "LuauAssignmentOperation")) return null;
  }
  return null;
};

const startsWith = (keys: readonly string[], prefix: readonly string[]) =>
  prefix.length <= keys.length && prefix.every((key, index) => keys[index] === key);

const sameRoot = (a: Place, b: Place) =>
  a.name === b.name && a.binding === b.binding && (a.binding === null || a.script === b.script);

const fieldKind = (value: LuauValueShape): Field =>
  value.kind === "function" ? "function" : value.kind === "table" || value.kind === "instance" || value.kind === "data" ? "data" : "unknown";

const appliedBlocks = (writes: readonly ScriptWrite[]): ScriptWrite[] => {
  const replacedAt = new Map<string, number>();
  const parents = new Map<string, Place[]>();
  const targetOf = ({ keys }: ScriptWrite) => JSON.stringify(keys);
  writes.forEach((write, index) => {
    const { define } = write;
    const target = targetOf(write);
    if (define?.mode === "replace") replacedAt.set(target, index);
    else if (define && !define.mode) parents.set(target, [...(parents.get(target) ?? []), ...define.parents]);
  });
  return writes.flatMap((write, index) => {
    const { define } = write;
    if (!define) return [write];
    const target = targetOf(write);
    const from = replacedAt.get(target);
    if (from !== undefined && (!define.mode || index < from)) return [];
    return [{ ...write, define: { ...define, parents: parents.get(target) ?? define.parents } }];
  });
};

class MemberReader {
  private readonly fields = new Map<string, Field>();
  private readonly read = new Set<string>();
  private readonly scripts: Script[];
  private readonly writes = new Map<string, ScriptWrite[]>();
  private readonly script: Script | undefined;
  private readonly written = new Set<string>();
  private readonly named = new Set<string>();

  constructor(
    scripts: Iterable<AnnotatedScript>,
    private readonly context: Record<string, any> | undefined,
    tree: Tree,
    private readonly receiver: LuauNamePath,
    private readonly calls: boolean,
  ) {
    this.scripts = [...scripts].flatMap(({ tree, read }) => {
      if (!tree) return [];
      const text = read(0, tree.length);
      const cache = new LuauDocumentCache();
      return [{ tree, text, bindings: new LocalBindings(tree, read, bodyDeclarationsOf(tree, () => text, cache)), cache }];
    });
    this.script = this.scripts.find((script) => script.tree === tree);
  }

  memberFields(): Map<string, Field> {
    const place = this.script && this.placeOf(this.script, this.receiver);
    if (place) this.collect(place);
    return this.fields;
  }

  fieldNames(): ReadonlySet<string> {
    return this.named;
  }

  receiverIsLocal(): boolean {
    return !!this.script && this.script.bindings.bindingOf(this.receiver.from) !== null;
  }

  private placeOf(script: Script, path: LuauNamePath, node?: SyntaxNode): Place | null {
    const binding = script.bindings.bindingOf(path.from);
    const named = { script, name: path.name, binding, keys: path.keys };
    if (path.name !== "self") return named; // not a node name
    const method = this.methodAround(script, node ?? innermostNodeAt(script.tree, path.from));
    if (binding !== null && (!method || binding > method.from)) return named;
    const owner = method?.owner();
    return owner ? { ...owner, keys: [...owner.keys, ...path.keys] } : null;
  }

  private methodAround(script: Script, self: SyntaxNode): { from: number; owner: () => Place | null } | null {
    for (let node: SyntaxNode | null = self; node; node = node.parent) {
      if (!LOCAL_SCOPE_NODES.functionLike.has(node.name)) continue;
      const { from, parent } = node;
      if (isDefineMemberContent(parent)) {
        return { from, owner: () => this.definePlace(script, defineOfMemberContent(parent!)!) };
      }
      const declared = this.declaredFunction(script, node);
      if (!declared?.method || declared.path.from === self.from) continue;
      const owner = { ...declared.path, keys: declared.path.keys.slice(0, -1) };
      const name = node.resolveInner(owner.from, 1);
      return { from, owner: () => this.placeOf(script, owner, name) };
    }
    return null;
  }

  private declaredFunction(script: Script, definition: SyntaxNode): { path: LuauNamePath; method: boolean } | null {
    const node = definition.getChild(`${definition.name}_content`)?.getChild("LuauAccessPath");
    if (!node) return null;
    const text = script.text.slice(node.from, node.to);
    const path = readLuauNamePath(text.replace(METHOD_COLON, "."), node.from);
    return path && { path, method: METHOD_COLON.test(text) };
  }

  private definePlace(script: Script, define: SyntaxNode): Place | null {
    const name = getDescendent("LuauDefineName", define);
    if (!name) return null;
    const text = (node: SyntaxNode) => script.text.slice(node.from, node.to).trim();
    const kind = defineKindNode(define);
    return { script, name: text(kind ?? name), binding: null, keys: kind ? [text(name)] : [] };
  }

  private parentPlaces(define: SyntaxNode, { script, name, binding, keys }: Place, amends: boolean): Place[] {
    if (keys.length === 0) return [];
    const parent = amends ? null : defineParentNode(define);
    return [{ script, name, binding, keys: parent ? [script.text.slice(parent.from, parent.to).trim()] : [] }];
  }

  private propertyKey(script: Script, property: SyntaxNode): string | undefined {
    const key = writtenKeyNode(property);
    if (key?.name === "LuauDefineParenKey") return parenKeyText(key, (from, to) => script.text.slice(from, to));
    if (key?.name === "LuauTableIndexDeclaration") {
      return readLuauStringKey(containerValueNodes(key), script.text, script.cache);
    }
    const name = propertyNameNode(property);
    return name ? script.text.slice(name.from, name.to).trim() : undefined;
  }

  private defineShape(script: Script, content: SyntaxNode | null): LuauValueShape {
    const fields: { key: string; value: LuauValueShape }[] = [];
    const lineBefore = (at: number) => script.text.lastIndexOf("\n", at - 1);
    for (let child = content?.firstChild; child; child = child.nextSibling) {
      if (!isDefineMember(child) || isDefineMethodCall(child, lineBefore)) continue;
      const property = child.name === "LuauPropertyDefinition";
      const method = property ? undefined : getDescendent("LuauFunctionName", child);
      const key = method ? script.text.slice(method.from, method.to).trim() : this.propertyKey(script, child);
      if (!key) continue;
      const block = property ? getDescendent("LuauDefineBlock_content", child) : undefined;
      const value: LuauValueShape = !property
        ? FUNCTION
        : block
          ? this.defineShape(script, block)
          : readLuauValueShape(assignmentValues(child), script.text, script.cache);
      fields.push({ key, value });
    }
    return { kind: "table", fields };
  }

  private writesTo(root: Place): ScriptWrite[] {
    const scripts = root.binding === null ? this.scripts : [root.script];
    const key = JSON.stringify([root.binding === null ? null : this.scripts.indexOf(root.script), root.name, root.binding]);
    const known = this.writes.get(key);
    if (known) return known;
    const writes = appliedBlocks(
      scripts.flatMap((script) => this.writesIn(script, root).map((write) => ({ ...write, script }))),
    );
    this.writes.set(key, writes);
    return writes;
  }

  private writesIn(script: Script, root: Place): PlacedWrite[] {
    const writes: PlacedWrite[] = [];
    const names = new RegExp(`\\b(?:${root.name}|self)\\b`, "g");
    const topLevel = topLevelNodes(script.tree);
    const owner = root.binding === null ? undefined : topLevel.find((node) => node.to > root.binding!);
    const scope = owner && CLOSED_SCOPES.has(owner.name) ? owner : undefined;
    let at = 0;
    names.lastIndex = scope?.from ?? 0;
    for (const { index } of script.text.matchAll(names)) {
      if (scope && index >= scope.to) break;
      while (at < topLevel.length && topLevel[at]!.to <= index) at += 1;
      const node = topLevel[at]?.resolveInner(index, 1);
      if (node?.from !== index) continue;
      const write = DEFINE_NAMES.has(node.name) ? this.defineWrite(script, node, root) : this.assignment(script, node, root);
      if (write) writes.push(write);
    }
    return writes;
  }

  private defineWrite(script: Script, name: SyntaxNode, root: Place): PlacedWrite | null {
    const define = this.enclosingDefine(name);
    const target = define && this.definePlace(script, define);
    if (!target || !sameRoot(target, root)) return null;
    const read = (from: number, to: number) => script.text.slice(from, to);
    const mode = amendModeOf(define, read);
    if (mode && amendRejection(define, read)) return null;
    return {
      keys: target.keys,
      value: () => this.defineShape(script, defineMemberContent(define)),
      define: { mode, parents: this.parentPlaces(define, target, mode !== undefined) },
    };
  }

  private assignment(script: Script, name: SyntaxNode, root: Place): PlacedWrite | null {
    if (!ROOT_NAMES.has(name.name) || (script === this.script && name.from === this.receiver.from)) return null;
    const path = accessPathAround(name);
    if (path && path.from !== name.from) return null;
    const statement = statementAssigning(name, path);
    if (!statement) return null;
    const owner = this.placeOf(script, { name: script.text.slice(name.from, name.to), from: name.from, keys: [] }, name);
    if (!owner || !sameRoot(owner, root)) return null;
    if (statement.name === "LuauFunctionDefinition") {
      const declared = this.declaredFunction(script, statement);
      if (declared?.path.from !== name.from) return null;
      return { keys: [...owner.keys, ...declared.path.keys], value: () => FUNCTION };
    }
    const target = path ? readLuauNamePath(script.text.slice(path.from, path.to), path.from) : { keys: [] };
    if (!target) return null;
    const read = () =>
      readLuauWrites(statement, script.text, script.cache).find((write) => write.target.from === name.from)?.value;
    return { keys: [...owner.keys, ...target.keys], value: read };
  }

  private enclosingDefine(node: SyntaxNode): SyntaxNode | null {
    let define: SyntaxNode | null = node;
    while (define && define.name !== "LuauDefine") define = define.parent;
    return define;
  }

  private collect(place: Place, inherited = false) {
    const key = JSON.stringify([this.scripts.indexOf(place.script), place.name, place.binding, place.keys, inherited]);
    if (this.read.has(key) || this.read.size >= MAX_PLACES) return;
    this.read.add(key);
    const depth = place.keys.length;
    const parents: Place[] = [];
    let defined = false;
    let ownsKey = false;
    for (const { script, keys: target, value, define } of this.writesTo(place)) {
      defined ||= !!define;
      if (startsWith(place.keys, target)) {
        const keys = place.keys.slice(target.length);
        const shape = value();
        if (!shape) continue;
        this.collectValue(script, shape, keys);
        if (!define || target.length === 0) continue;
        ownsKey ||= shape.kind === "table" && shape.fields.some((field) => field.key === keys[0]);
        for (const parent of define.parents) parents.push({ ...parent, keys: [...parent.keys, ...keys] });
      } else if (startsWith(target, place.keys) && !(inherited && define)) {
        if (define) this.add(target[depth]!, "data", false, this.holdsAssets(place));
        else this.collectAssigned(target[depth]!, target.length === depth + 1, value);
      }
    }
    if (!ownsKey) for (const parent of parents) this.collect(parent, true);
    if (defined) this.collectContext(place, inherited);
  }

  private collectAssigned(key: string, whole: boolean, value: PlacedWrite["value"]) {
    const known = this.written.has(key) && this.fields.get(key);
    if (known && (known === "function" || !whole || !this.calls)) return;
    const shape = value();
    if (shape) this.add(key, whole ? fieldKind(shape) : "data");
  }

  private collectValue(script: Script, value: LuauValueShape, keys: string[]) {
    if (value.kind === "either") {
      for (const option of value.values) this.collectValue(script, option, keys);
    } else if (value.kind === "path" || value.kind === "instance") {
      const place = this.placeOf(script, { ...value.path, keys: [...value.path.keys, ...keys] });
      if (place) this.collect(place, value.kind === "instance");
    } else if (value.kind === "table") {
      for (const field of value.fields) {
        if (keys.length === 0) this.add(field.key, fieldKind(field.value));
        else if (field.key === keys[0]) this.collectValue(script, field.value, keys.slice(1));
      }
    }
  }

  private collectContext(place: Place, inherited: boolean) {
    const { name, keys } = place;
    const entries = this.context?.[name];
    const defaults = entries?.["$default"];
    for (const root of inherited && keys.length === 0 ? [defaults] : [entries, defaults]) {
      let value = root;
      for (const key of keys) value = value != null && typeof value === "object" && Object.hasOwn(value, key) ? value[key] : undefined;
      if (value == null || typeof value !== "object" || Array.isArray(value)) continue;
      for (const key of Object.keys(value)) if (!key.startsWith("$")) this.add(key, "data", false, this.holdsAssets(place));
    }
  }

  private holdsAssets({ name, binding, keys }: Place): boolean {
    return binding === null && keys.length === 0 && ASSET_KINDS.has(name);
  }

  private add(key: string, field: Field, written = true, asset = false) {
    if (written) this.written.add(key);
    if (!asset) this.named.add(key);
    const known = this.fields.get(key);
    if (known === undefined || field === "function" || (known === "data" && field === "unknown")) this.fields.set(key, field);
  }
}

const isOffered = (name: string, field: Field, operator: MemberSite["operator"]): boolean => {
  if (operator === '"' || operator === "'") return !name.includes(operator) && !ESCAPED_IN_QUOTES.test(name);
  if (operator === ":" && field === "data") return false;
  return PLAIN_FIELD.test(name) && !RESERVED.has(name);
};

export const getMemberCompletions = (
  document: SparkdownDocument,
  tree: Tree,
  scripts: Map<string, AnnotatedScript>,
  program: SparkProgram | undefined,
  offset: number,
): MemberCompletions | undefined => {
  const site = memberSiteAt(tree, offset, (from, to) => document.read(from, to), isLuauFile(document.uri));
  if (!site) return undefined;
  if (!site.receiver) return { items: [], library: [] };
  const range = document.range(site.from, site.to);
  const items: CompletionItem[] = [];
  const reader = new MemberReader(scripts.values(), program?.context, tree, site.receiver, site.operator === ":");
  for (const [name, field] of reader.memberFields()) {
    if (!isOffered(name, field, site.operator)) continue;
    items.push({
      label: name,
      kind: field === "function" ? CompletionItemKind.Method : CompletionItemKind.Field,
      textEdit: { range, newText: name },
    });
  }
  const globalName = reader.receiverIsLocal() ? undefined : site.receiver.name;
  const receiverPath = globalName === undefined ? undefined : [globalName, ...site.receiver.keys].join(".");
  const globalPath = site.operator === "." ? receiverPath : undefined;
  const library =
    receiverPath !== undefined && (site.operator === "." || site.operator === ":")
      ? standardLibraryMembers(receiverPath, site.operator).map((item) => ({
          ...item,
          textEdit: { range, newText: item.label },
        }))
      : [];
  const typed = offset < site.to ? undefined : document.read(site.from, offset);
  return { items, library, globalName, globalPath, typed, fieldNames: reader.fieldNames() };
};
