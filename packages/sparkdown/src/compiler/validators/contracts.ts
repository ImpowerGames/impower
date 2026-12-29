import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import type { LuauDocumentCache } from "../typecheck/bridge/luauDocumentCache";
import {
  mapScope,
  type AssetCollision,
  type Outcome,
  type OutcomeSpan,
  type SuppressionScope,
} from "../types/diagnosticTypes";
import type { DefinitionLayersByName, DefinitionValues, WrittenValue } from "../types/definitionTypes";

export { mapScope, type Outcome, type OutcomeSpan, type SuppressionScope };

export const tableKeyId = (key: unknown): string =>
  typeof key === "string" ? key : JSON.stringify(key);

export interface ProjectReadView {
  has(type: string, name: string): boolean;
  entry(type: string, name: string): any;
  names(type: string): readonly string[];
  types(): readonly string[];
  get<Key, Value>(table: Table<Key, Value>, key: Key): Value;
}

export interface DerivedTable<Key, Value> {
  name: string;
  compute(key: Key, read: ProjectReadView): Value;
  equal?(a: Value, b: Value): boolean;
}

export interface ProjectInputs {
  functionLocations?: Readonly<Record<string, unknown>>;
  sceneLocations?: Readonly<Record<string, unknown>>;
  knotLocations?: Readonly<Record<string, unknown>>;
  sparkle?: object;
  morphs?: object;
  definitions?: object;
  declaredParentTypes?: ReadonlySet<string>;
  context?: object;
  files?: Readonly<Record<string, object>>;
  definitionLayers?: DefinitionLayersByName;
  definedEntries?: object;
  builtinContext?: object;
  readsField?: (path: readonly string[], at: number) => boolean;
  writtenValues?: ReadonlyMap<string, readonly WrittenValue[]>;
  definitionValues?: ReadonlyMap<string, DefinitionValues>;
  contextTypeOrder?: readonly string[];
  implicitNames?: ReadonlyMap<string, ReadonlyMap<number, readonly string[]>>;
  factKeys?: (validator: string) => ReadonlySet<string>;
  writtenMorphs?: ReadonlyMap<string, WrittenMorphInput>;
  assetCollisions?: ReadonlyMap<string, readonly AssetCollision[]>;
}

export interface WrittenMorphInput {
  own: Record<string, unknown>;
  parent: string;
}

export interface InputTable<Key, Value> {
  name: string;
  input(key: Key, inputs: ProjectInputs): Value;
  equal?(a: Value, b: Value): boolean;
}

export type Table<Key, Value> = DerivedTable<Key, Value> | InputTable<Key, Value>;

export const isInputTable = <Key, Value>(table: Table<Key, Value>): table is InputTable<Key, Value> =>
  "input" in table;

export interface AnnotationItem<Value> {
  from: number;
  to: number;
  value: Value;
  written: string;
  rootIsLocal?: boolean;
}

export interface NodeView extends SyntaxNodeLike {
  readonly parent: NodeView | null;
  readonly firstChild: NodeView | null;
  readonly lastChild: NodeView | null;
  readonly nextSibling: NodeView | null;
  readonly prevSibling: NodeView | null;
  children(): readonly NodeView[];
  text(): string;
  inTree<Reading>(read: (node: SyntaxNodeLike, text: (from: number, to: number) => string) => Reading): Reading;
}

export interface ScriptFacts {
  uri: string;
  builtinNames: Pick<ReadonlySet<string>, "has">;
  builtinTypes: Pick<ReadonlySet<string>, "has">;
  loweredTypes?: Pick<ReadonlySet<string>, "has">;
  luauCache?: LuauDocumentCache;
}

export interface ScriptPlace {
  node(): NodeView;
  documentText(): string;
  noteRead(from: number, to: number): void;
  luauCache?: LuauDocumentCache;
}

export interface LocalSyntaxRule {
  name: string;
  nodes: readonly string[];
  check(node: NodeView, script: ScriptFacts, place: ScriptPlace): Outcome[];
}

export interface NodeRule extends LocalSyntaxRule {
  check(node: NodeView): Outcome[];
}

export interface LoweredFlow {
  name: string;
  from: number;
  to: number;
}

export interface ScriptStory {
  read(from: number, to: number): string;
  flowsAt(statementFrom: number): readonly LoweredFlow[];
}

export interface ScriptRule {
  name: string;
  check(statements: readonly NodeView[], script: ScriptFacts, story: ScriptStory): Outcome[];
}

export interface ProjectItem {
  from: number;
  to: number;
}

export type ItemSource = { nodes: readonly string[] } | { annotations: string } | "project";

export interface StatementValidator<Item, Fact = never> {
  name: string;
  items: ItemSource;
  suppresses?: readonly string[];
  offsetFromRoot?(value: unknown): number | undefined;
  check(item: Item, read: ProjectReadView, emit: (key: string, fact: Fact) => void): Outcome[];
}

export interface FactPlace {
  uri: string;
  line: number;
  path?: string;
}

export type GroupOutcome = Outcome & { fact: number };

export interface ProjectLocation {
  uri: string;
  from: number;
  to: number;
}

export type ProjectPlacement = { at: object; word?: string } | { uri: string };

export type ProjectOutcome = Outcome & { place: ProjectPlacement };

export interface ProjectCheck<Key> {
  name: string;
  keys(read: ProjectReadView): readonly Key[];
  check(key: Key, read: ProjectReadView): ProjectOutcome[];
}

export interface GroupValidator<Fact> {
  name: string;
  facts: StatementValidator<any, Fact>;
  suppresses?: readonly string[];
  check(key: string, facts: readonly Fact[], read: ProjectReadView, place: (fact: number, offset?: number) => FactPlace): GroupOutcome[];
}
