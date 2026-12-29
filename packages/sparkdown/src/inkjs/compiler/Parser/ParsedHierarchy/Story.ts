import { GLOBAL_PLACE } from "../../../../program/localPlaces";
import { AuthorWarning } from "./AuthorWarning";
import { bumpCompileEpoch } from "./CompileEpoch";
import {
  RecordingMap,
  RecordingSet,
  recordRead,
  resolutionTap,
} from "./ResolutionTap";
import { ConstantDeclaration } from "./Declaration/ConstantDeclaration";
import type { DiagnosticDetail, ErrorHandler } from "../../../../compiler/types/Error";
import { ErrorType } from "../ErrorType";
import { ExternalDeclaration } from "./Declaration/ExternalDeclaration";
import {
  refusedLibraryFunctionName,
  reportDuplicateIdentifier,
  type NamedDeclaration,
} from "./DuplicateIdentifier";
import { FlowBase } from "./Flow/FlowBase";
import { Divert } from "./Divert/Divert";
import { DivertTarget } from "./Divert/DivertTarget";
import { FlowLevel } from "./Flow/FlowLevel";
import { IncludedFile } from "./IncludedFile";
import { StructDefinition } from "./Struct/StructDefinition";
import { ParsedObject } from "./Object";
import { SymbolType } from "./SymbolType";
import { Text } from "./Text";
import { StructDefinition as RuntimeStructDefinition } from "../../../../program/StructDefinition";
import { Identifier } from "./Identifier";
import { asOrNull } from "../../../../compiler/types/TypeAssertion";
import { ClosestFlowBase } from "./Flow/ClosestFlowBase";
import { FunctionCall } from "./FunctionCall";
import { Path } from "./Path";
import { inSetupOrder } from "./Variable/SetupOrder";
import { overriddenBuiltinKey, rootOverrideKey } from "./Variable/OverrideKeys";
import { ANY_GLOBAL, StorePropertyAssignment } from "./Variable/StorePropertyAssignment";
import { FieldReads, fieldsAmendedBy, type FieldPath } from "./Variable/StartingReads";
import {
  type HeldRead,
  type StartingValue,
  type StartingValueRefusal,
  VariableAssignment,
} from "./Variable/VariableAssignment";
import { DebugMetadata } from "../../../../compiler/diagnostics/DebugMetadata";
import { Stitch } from "./Stitch";
import { RESERVED } from "../../../../compiler/typecheck/bridge/LuauUnitNodes";
import { ClosureExpression } from "./Expression/ClosureExpression";
import { IndexExpression } from "./Expression/IndexExpression";
import { ObjectExpression } from "./Expression/ObjectExpression";
import { GLOBALS_TABLE_NAME, VariableReference } from "./Variable/VariableReference";
import { definitionIn, defines, writesField } from "./Variable/definedFields";
import { initialReads } from "./Variable/InitialReads";
import {
  type BuiltinDefinitions,
  definitionHoldsField,
  type DefinitionFacts,
  isBuiltinDefinition,
} from "./Variable/definitionFieldReads";
import { ANY_FIELD, fieldKey, functionKey } from "../../../../program/fieldWrites";
import { isStdLibConstantName, isStdLibFunctionName, isStdLibNamespaceName } from "../../../../program/stdlib/StdLibSignatures";
import { isFileAssetType } from "../../../../compiler/diagnostics/messageFormatting";
import { KIND_DEFAULTS } from "../../../../compiler/syntax/amendSyntax";

const writtenBodyOf = ({ expression }: VariableAssignment): ObjectExpression | null =>
  expression instanceof FunctionCall ? asOrNull(expression.args[0], ObjectExpression) : null;

const namesStyle = ([kind, name]: readonly string[]): boolean => kind === "style" && name !== undefined;

const hasUndeclaredMembers = (kind: string): boolean => isFileAssetType(kind) || kind === "style";

const isReferenceTo = (obj: ParsedObject | undefined, name: string): boolean =>
  obj instanceof VariableReference && obj.path.length === 1 && obj.name === name;

const isGlobalsTable = (obj: ParsedObject | undefined): boolean =>
  isReferenceTo(obj, "_G") || (obj instanceof FunctionCall && obj.name === "getfenv");

const isOnlyIndexed = (table: ParsedObject): boolean => {
  const holder = table.parent instanceof Divert ? table.parent.parent : table.parent;
  if (holder instanceof IndexExpression || holder instanceof StorePropertyAssignment) {
    return holder.baseExpression === table;
  }
  if (holder instanceof VariableAssignment) {
    return holder.holdsStoreTable;
  }
  return (
    holder instanceof FunctionCall &&
    holder.args[0] === table &&
    (holder.name === "rawget" || (holder.name === "rawset" && holder.shouldPopReturnedValue))
  );
};

export const globalsTableWrite = (obj: ParsedObject): string | null => {
  if (isGlobalsTable(obj)) {
    return isOnlyIndexed(obj) ? null : ANY_GLOBAL;
  }
  if (isReferenceTo(obj, "getfenv")) {
    return ANY_GLOBAL;
  }
  if (obj instanceof StorePropertyAssignment) {
    const { base, key } = obj.writtenTarget ?? {
      base: obj.baseExpression,
      key: obj.keyExpression,
    };
    return isGlobalsTable(base) ? StorePropertyAssignment.globalWrittenAt(key) : null;
  }
  if (obj instanceof FunctionCall && obj.name === "rawset") {
    const [table, key] = obj.args;
    return key && isGlobalsTable(table) ? StorePropertyAssignment.globalWrittenAt(key) : null;
  }
  return null;
};

/** The stores through the globals table (`globalsTableWrite`) that the
 *  arguments of `obj` hold at any depth when `obj` is a call of a builtin
 *  whose preparation took its arguments out of its content
 *  (`FunctionCall.PrepareIntoContainer`), in their order: a walk of the
 *  story's content, which the walks for its global writes are, does not
 *  reach them (`assert(rawset(_G, k, g))`). Empty for any other object,
 *  whose content holds what it holds. */
export const detachedGlobalsTableWrites = (obj: ParsedObject): ParsedObject[] => {
  if (!(obj instanceof FunctionCall) || obj.content.includes(obj.proxyDivert)) {
    return [];
  }
  const found: ParsedObject[] = [];
  const visit = (held: ParsedObject): void => {
    if (globalsTableWrite(held) !== null) {
      found.push(held);
    }
    found.push(...detachedGlobalsTableWrites(held));
    for (const child of held.content ?? []) {
      visit(child);
    }
  };
  for (const arg of obj.args) {
    visit(arg);
  }
  return found;
};

const samePosition = (a: DebugMetadata, b: DebugMetadata): boolean =>
  a.filePath === b.filePath &&
  a.startLineNumber === b.startLineNumber &&
  a.startCharacterNumber === b.startCharacterNumber &&
  a.endLineNumber === b.endLineNumber &&
  a.endCharacterNumber === b.endCharacterNumber;

const reportRangeOf = (raiser: ParsedObject): DebugMetadata | null => {
  let owner: ParsedObject | null = raiser;
  while (owner && !owner.reportRange && !owner.ownDebugMetadata) {
    owner = owner.parent;
  }
  return owner?.reportRange ?? null;
};

// Whether the only position `source` has is that of a scene, branch or
// function around it. A source stamped with its own position always keeps
// it. Otherwise it inherits from the nearest object that has one: the flow
// itself, or a weave the assembly gave the flow's position. That position is
// the flow's declaration, not the code the diagnostic is about. A diagnostic
// about the flow itself has the flow as its source and keeps its position.
const locatedOnlyByEnclosingFlow = (source: ParsedObject): boolean => {
  let owner: ParsedObject | null = source;
  while (owner && !owner.ownDebugMetadata) {
    owner = owner.parent;
  }
  if (!owner || owner === source) {
    return false;
  }
  if (owner instanceof FlowBase) {
    return true;
  }
  const position = owner.ownDebugMetadata!;
  for (let node = owner.parent; node; node = node.parent) {
    if (node instanceof FlowBase) {
      const flowPosition = node.debugMetadata;
      if (flowPosition && samePosition(flowPosition, position)) {
        return true;
      }
    }
  }
  return false;
};

/** The calls under `root`, a call's own arguments included, and the
 *  function values, by the name each names: the candidate sites of a
 *  function nested in `root`, where its upvalue parameters are filled
 *  (`FlowBase.IsBoundLocallyAt`). */
export function functionSitesUnder(root: ParsedObject): Map<string, ParsedObject[]> {
  const byName = new Map<string, ParsedObject[]>();
  const add = (name: string | null | undefined, site: ParsedObject) => {
    if (name) {
      const sites = byName.get(name) ?? [];
      sites.push(site);
      byName.set(name, sites);
    }
  };
  const seen = new Set<ParsedObject>();
  const walk = (obj: ParsedObject): void => {
    const children =
      obj instanceof FunctionCall
        ? [...(obj.content ?? []), ...(obj.args ?? [])]
        : (obj.content ?? []);
    for (const child of children) {
      if (seen.has(child)) {
        continue;
      }
      seen.add(child);
      if (child instanceof DivertTarget && child.isFunctionValue) {
        add(child.divert.target?.dotSeparatedComponents, child);
      } else if (child instanceof FunctionCall) {
        add(child.name, child);
      }
      walk(child);
    }
  };
  walk(root);
  return byName;
}

/** The sites among `candidates` (calls and function values) whose path
 *  resolves to `flow` from where each is written (`Path.ResolveFromContext`),
 *  so that a same-named function nested elsewhere keeps its own sites. */
export function sitesNaming(
  flow: FlowBase,
  candidates: readonly ParsedObject[],
): ParsedObject[] {
  return candidates.filter((site) => {
    const divert =
      site instanceof DivertTarget
        ? site.divert
        : site instanceof FunctionCall
          ? site.proxyDivert
          : null;
    return divert?.target?.ResolveFromContext(divert) === flow;
  });
}

export class Story extends FlowBase {
  /**
   * Luau's keywords, the only words a name may not be. Sparkdown's own
   * statements (`store`, `const`, `define`, `scene`, `branch`, ...) are
   * recognized by their shape, so their words are names wherever Luau allows
   * one (docs/runtime/DIVERGENCES.md, "Only Luau's keywords are reserved").
   */
  public static readonly IsReservedKeyword = (name?: string): boolean =>
    name !== undefined && RESERVED.has(name);

  private _errorHandler: ErrorHandler | null = null;
  private _hadError: boolean = false;
  private _hadWarning: boolean = false;
  private _structDefs: Map<string, StructDefinition> = new RecordingMap(
    () => "structs",
  );


  get flowLevel(): FlowLevel {
    return FlowLevel.Story;
  }

  get hadError(): boolean {
    return this._hadError;
  }

  get hadWarning(): boolean {
    return this._hadWarning;
  }

  public constants: Map<string, ConstantDeclaration> = new RecordingMap(
    () => "consts",
  );
  protected _firstConstants: Map<string, ConstantDeclaration> =
    new RecordingMap(() => "consts");
  public firstConstantNamed(name: string): ConstantDeclaration | undefined {
    return this._firstConstants.get(name);
  }

  public externals: Map<string, ExternalDeclaration> = new RecordingMap(
    () => "externals",
  );

  /** Declare the bare globals the builtins prelude creates at runtime (its
   *  type roots), without initializing them here. A compile that does not
   *  seed the prelude into the story (the editor's diagnostics compiler)
   *  still has every builtin table at runtime, because every host seeds it;
   *  without these markers a reference such as `game.loading.percent`
   *  reports "Cannot find item or path" in the editor and nowhere else.
   *
   *  Runs before the program path's resolution, so the markers are always
   *  the incumbents when the program's own declarations register during
   *  preparation. An authored define of the same name then takes the slot
   *  outright and the marker is dropped; an authored `store` or `const` of that name is reported as a
   *  duplicate identifier, as it is in a seeded compile (see
   *  FlowBase.AddNewVariableDeclaration).
   *
   *  `names` must hold only names the seeded runtime really has: a marker
   *  captures every `-> name` divert as a variable divert, exactly as the
   *  real global does in a seeded compile, so a name that is not a runtime
   *  global would make a same-named scene unreachable. The compiler reports
   *  each divert so captured and each function of a `.luau` file that shares
   *  a real global's name (SparkdownCompiler.reportBuiltinGlobalCollisions),
   *  and each top-level scene, function or branch outside a scene that does
   *  (validators/script/builtinGlobalNames). */
  public DeclareBuiltinGlobals(names: Iterable<string>): void {
    const declared = new Set<string>();
    for (const name of names) {
      if (!name) {
        continue;
      }
      declared.add(name);
      const va = new VariableAssignment({
        variableIdentifier: new Identifier(name),
        isGlobalDeclaration: true,
        isDefineDeclaration: true,
      });
      va.isPreludeDeclaration = true;
      this.AddNewVariableDeclaration(va);
    }
    this.builtinGlobalNames = declared;
  }

  /** The names {@link DeclareBuiltinGlobals} declared for this compile. */
  public builtinGlobalNames: ReadonlySet<string> = new Set();

  /** Diverts whose target resolved, during resolution, to a global
   *  named in {@link builtinGlobalNames}: `-> game` binds to the builtin's
   *  variable (a table at runtime, whether the prelude's own or an authored
   *  override), so it can never reach a scene, branch, or label of that
   *  name and fails when run. `warning` marks a divert whose name the author
   *  binds, by a parameter or local of its enclosing flow or by an
   *  assignment to the global anywhere in the story, so what it binds to
   *  depends on whether that binding holds a divert target when it runs.
   *  The compiler reports each one
   *  (SparkdownCompiler.reportBuiltinGlobalCollisions). */
  public builtinGlobalDiverts: {
    name: string;
    divert: ParsedObject;
    warning: boolean;
  }[] = [];

  private _globalAssignmentNames: Set<string> | null = null;

  /** The names written to the global scope by a plain assignment
   *  (`game = -> there`) or a store through the globals table (`_G.game = v`,
   *  `ANY_GLOBAL` for one whose key is not a literal) anywhere in the story,
   *  callables included: a global write is visible from every flow. An assignment that a `local` or
   *  parameter of its name certainly binds writes that binding, not the
   *  global, and is left out (`globalWriteName`). Built once per export, on
   *  first use, for {@link builtinGlobalDiverts}'s severity, which reads every
   *  assignment of the story. */
  public globalAssignmentNames(): ReadonlySet<string> {
    // Every assignment of the story answers, which a resolution of the
    // program path cannot name.
    recordRead("*");
    return this.globalWriteNames(resolutionTap()?.assignments());
  }

  /** Whether a plain assignment or a store through the globals table
   *  anywhere in the story writes the global `name` (`globalWriteName`), for a call of a top-level function of that
   *  name, which calls what the global holds when it does (`Divert`). Only
   *  the name is read: every assignment of it declares it, with how
   *  (`ProgramResolver.shapeOf`, `decideWrites`), so a statement that adds,
   *  removes or rescopes one declares the name otherwise. */
  public assignsGlobally(name: string): boolean {
    recordRead(name);
    const tap = resolutionTap();
    return tap
      ? tap.globalWrite(name)
      : this.globalWriteNames(undefined).has(name);
  }

  public MayAssignGlobally(name: string): boolean {
    return this.assignsGlobally(name) || this.assignsGlobally(ANY_GLOBAL);
  }

  public HidesLibrary(name: string): boolean {
    return (
      !!this.variableDeclarations.get(name)?.isGlobalDeclaration ||
      this.DeclaresFunction(name) ||
      this.MayAssignGlobally(name)
    );
  }

  public ReadsGlobalField(name: string, field: string): boolean {
    if (name === GLOBALS_TABLE_NAME) return true;
    if (this.DeclaresDefinition(name, field)) return false;
    const declaration = this.variableDeclarations.get(name);
    if (declaration?.isDefineDeclaration || this.builtinGlobalNames.has(name)) {
      const isWritten = this.WritesField(fieldKey(name, field));
      const mayBeWritten = this.WritesField(fieldKey(name, ANY_FIELD));
      return !hasUndeclaredMembers(name) && (isWritten || mayBeWritten);
    }
    return !!declaration?.isGlobalDeclaration || isStdLibNamespaceName(name) || this.assignsGlobally(name);
  }

  public HoldsDefinition(kind: string, name: string): boolean {
    return this.DeclaresDefinition(kind, name) || isBuiltinDefinition(this.definitionFacts, kind, name);
  }

  private get definitionFacts(): DefinitionFacts {
    return {
      writes: (key) => this.WritesField(key),
      declarationOf: (of, named) => this.DefinitionNamed(of, named),
      builtins: this.builtinDefinitions,
    };
  }

  public ReadsFieldAlong([kind, name, ...fields]: readonly string[]): boolean {
    const facts = this.definitionFacts;
    if (this.HoldsDefinition(kind!, name!)) {
      return definitionHoldsField(facts, kind!, name!, fields);
    }
    if (this.variableDeclarations.get(kind!)?.isDefineDeclaration || this.builtinGlobalNames.has(kind!)) {
      return !hasUndeclaredMembers(kind!) && definitionHoldsField(facts, "", kind!, [name!, ...fields]);
    }
    return this.ReadsGlobalField(kind!, name!);
  }

  public MayHoldField(path: readonly string[], at: number): boolean {
    const mayBeWritten = path.slice(1, at + 1).some((field) => this.WritesField(fieldKey(ANY_FIELD, field)));
    return this.ReadsFieldAlong(path) || mayBeWritten;
  }

  public builtinDefinitions: BuiltinDefinitions | undefined;

  private DeclaresDefinition(kind: string, name: string): boolean {
    return this.DefinitionNamed(kind, name) !== null;
  }

  private DefinitionNamed(kind: string, name: string): VariableAssignment | null {
    const joined = `$${kind}_${name}`;
    for (const key of [rootOverrideKey(joined), joined, `$${kind}_${joined}`, `$${joined}_${joined}`]) {
      const declaration = this.variableDeclarations.get(key);
      if (declaration && defines(declaration, kind, name)) return declaration;
    }
    return null;
  }

  private WritesField(key: string): boolean {
    recordRead(key);
    return this._writesField(key);
  }

  private _writesField: (key: string) => boolean = () => false;

  private DeclaresFunction(name: string): boolean {
    recordRead(name);
    return !!this._subFlowsByName.get(name)?.isFunction;
  }

  private _declaresVariable: (name: string) => boolean = () => false;

  private HidesLibraryFromConstants(name: string): boolean {
    recordRead(name);
    return (
      !this.constants.has(name) &&
      (this._declaresVariable(name) || this.DeclaresFunction(name))
    );
  }

  /** Whether the plain assignment `assignment` writes the global of its
   *  name: no `local` or parameter certainly binds it where it is written
   *  (`FlowBase.IsBoundLocallyAt`). The program path's resolver decides it
   *  as it shapes the statement that holds the assignment, and the
   *  assignment keeps the answer while the statement is carried
   *  (`VariableAssignment.boundLocally`); one it has not shaped is decided
   *  here, from the flow around it, and not kept. */
  public writesGlobal(assignment: VariableAssignment): boolean {
    if (assignment.isDeclaration) {
      return false;
    }
    return assignment.place === GLOBAL_PLACE || !(assignment.boundLocally ?? this.BindsLocally(assignment.variableName, assignment));
  }

  public BindsLocally(name: string, node: ParsedObject): boolean {
    return this.IsBoundLocallyAt(name, node, (flow) => {
      const around = asOrNull(ClosestFlowBase(flow), FlowBase) ?? this;
      return sitesNaming(
        flow,
        functionSitesUnder(around).get(flow.identifier?.name ?? "") ?? [],
      );
    });
  }

  /** The global `obj` writes: a plain assignment's name where it writes the
   *  global (`writesGlobal`), or the name a store through the globals table
   *  writes (`globalsTableWrite`), `ANY_GLOBAL` for a key the compiler cannot
   *  name; null for anything else. */
  public globalWriteName(obj: ParsedObject): string | null {
    if (obj instanceof VariableAssignment) {
      return this.writesGlobal(obj) ? obj.variableName : null;
    }
    return globalsTableWrite(obj);
  }

  /** The names `globalWriteName` finds written, of `known` assignments or,
   *  with none known, of every assignment the story holds. */
  private globalWriteNames(known: Iterable<ParsedObject> | undefined): ReadonlySet<string> {
    if (this._globalAssignmentNames) {
      return this._globalAssignmentNames;
    }
    const names = new Set<string>();
    const add = (child: ParsedObject): void => {
      const name = this.globalWriteName(child);
      if (name !== null) {
        names.add(name);
      }
    };
    const visit = (obj: ParsedObject): void => {
      for (const child of obj.content ?? []) {
        add(child);
        detachedGlobalsTableWrites(child).forEach(add);
        visit(child);
      }
    };
    // The program path's resolver knows each statement's assignments, read
    // once when the statement is lowered, and visits no statement for them.
    if (known) {
      for (const assignment of known) {
        add(assignment);
      }
    } else {
      visit(this);
    }
    this._globalAssignmentNames = names;
    return names;
  }


  constructor(toplevelObjects: ParsedObject[], isInclude: boolean = false) {
    // Don't do anything much on construction, leave it lightweight until
    // the program path's resolver resolves it.
    super(null, toplevelObjects, null, false, isInclude);
  }

  override get typeName(): string {
    return "Story";
  }

  // Before this function is called, our content holds an IncludedFile for
  // each story the compiler included: the builtins prelude, the documents a
  // `run` statement compiles, the project's other scripts and the member
  // functions' writes of those scripts (`SparkdownCompiler.
  // parseIncrementally`). So that an included story's flows are not entered
  // by running into them, we separate knots and stitches from anything else
  // defined at the top scope of the included story.
  //
  // Algorithm: For each IncludedFile we find, split its contents into
  // knots/stiches and any other content. Insert the normal content where the
  // IncludedFile stands, and add the knots/stitches to the main story's
  // flows.
  public override PreProcessTopLevelObjects(
    topLevelContent: ParsedObject[],
  ): void {
    super.PreProcessTopLevelObjects(topLevelContent);

    const flowsFromOtherFiles: ParsedObject[] = [];

    // Inject included files. Use an index-based loop instead of `for ... of`
    // so we can re-process the position after splicing in the included
    // file's content. If the included file's content starts with another
    // `IncludedFile` (the nested-include case — `main.ink` → `a.ink` →
    // `b.ink`), a naive `for ... of` would skip over it because the
    // iterator already advanced past the original position before the
    // splice inserted new items there. Restarting the index at `i` after
    // splicing means we re-visit the now-inserted child IncludedFile and
    // recursively process it.
    for (let i = 0; i < topLevelContent.length; i++) {
      const obj = topLevelContent[i]!;
      if (obj instanceof IncludedFile) {
        const file: IncludedFile = obj;

        // Remove the IncludedFile itself
        topLevelContent.splice(i, 1);

        const nonFlowContent: ParsedObject[] = [];
        const subStory = file.includedStory;
        // Allow empty file
        if (subStory.content != null) {
          for (const subStoryObj of subStory.content) {
            if (subStoryObj instanceof FlowBase) {
              flowsFromOtherFiles.push(subStoryObj);
            } else {
              nonFlowContent.push(subStoryObj);
            }
          }

          // Add newline on the end of the include
          nonFlowContent.push(new Text("\n"));

          // Add contents of the file in its place
          topLevelContent.splice(i, 0, ...nonFlowContent);
        }

        // Re-visit position `i`: if the first spliced-in item is itself
        // an `IncludedFile` (nested include), the next loop iteration
        // will process it. The `i--` cancels out the loop's `i++` so we
        // examine the same index again.
        i--;
        continue;
      }
    }

    // Add the flows we collected from the included files to the
    // end of our list of our content
    topLevelContent.splice(0, 0, ...flowsFromOtherFiles);
  }

  /** Begins a resolution of the program path, reporting diagnostics to
   *  `errorHandler`. */
  public BeginResolution(errorHandler: ErrorHandler | null): void {
    this._errorHandler = errorHandler;

    // Invalidate every node's diagnostic-dedup state from prior exports in
    // O(1) — the incremental pipeline reuses parsed nodes across compiles, and
    // a stale "already had warning" flag would silently drop a diagnostic a
    // cold compile emits (see CompileEpoch.ts).
    bumpCompileEpoch();
  }

  /** Begins preparing the statements (`ProgramResolver`), once the flows'
   *  labels are named. */
  public BeginPreparation(): void {
    this.builtinGlobalDiverts = [];
    this._globalAssignmentNames = null;
  }

  /** The names of the constants the story registered as globals: a
   *  constant that failed validation has no initializer among the globals,
   *  so it is not a global at all. */
  public RegisteredConstantNames(): Set<string> {
    const names = new Set<string>();
    for (const [name] of this.constants) {
      if (this.variableDeclarations.get(name)?.isConstantDeclaration) {
        names.add(name);
      }
    }
    return names;
  }

  /** Declares what the story declares outside its flows' generation: its
   *  constants (ahead of every other global) and its structs, and each
   *  struct property a pure data struct makes a global of; and empties its
   *  externals, which generation declares. `constDecls` and `structDecls`
   *  are the story's declarations of each kind
   *  in the order the story holds them. `runtimeStructOf` builds a struct's
   *  runtime definition, which the program path's resolver keeps for a
   *  struct whose statement it does not resolve again. Returns the structs'
   *  runtime definitions. */
  public DeclareStoryTables(
    constDecls: readonly ConstantDeclaration[],
    structDecls: readonly StructDefinition[],
    runtimeStructOf: (
      struct: StructDefinition,
    ) => RuntimeStructDefinition,
    declaresVariable: (name: string) => boolean,
    writesField: (key: string) => boolean,
  ): RuntimeStructDefinition[] {
    this._declaresVariable = declaresVariable;
    this._writesField = writesField;
    // Find all constants before main export begins, so that VariableReferences know
    // whether to generate a runtime variable reference or the literal value
    this.constants = new RecordingMap(() => "consts");
    this._firstConstants = new RecordingMap(() => "consts");
    for (const constDecl of constDecls) {
      const name = constDecl.constantName!;
      const existing = this._firstConstants.get(name);
      this._firstConstants.set(
        name,
        existing
          ? reportDuplicateIdentifier({
              name,
              first: existing,
              second: constDecl,
              raiser: this,
            })
          : constDecl,
      );
      this.constants.set(name, constDecl);
    }

    // Constants are ordinary runtime globals: each gets a synthetic
    // declaration registered here, BEFORE any generation runs, so that
    // `variableDeclarations` (an insertion-ordered Map, which the global-init
    // container is emitted from) lists every constant ahead of every
    // store/define. That ordering is what lets `store B = SOME_CONST` work
    // regardless of the order they appear in the source.
    //
    // They used to be inlined into each reference site instead, which made
    // ordering irrelevant but copied the constant's whole runtime-object
    // graph per reference — and threw outright for any initializer
    // containing an operator, because `NativeFunctionCall` has no `Copy()`.
    this.unregisterableConstants = new RecordingSet<string>();
    this.RegisterConstantGlobals();

    // Struct definitions are treated like constants too - they should be usable
    // from other variable declarations.
    this._structDefs = new RecordingMap(() => "structs");
    const runtimeStructs: RuntimeStructDefinition[] = [];
    for (const structDef of structDecls) {
      if (structDef.identifier?.name) {
        this._structDefs.set(structDef.identifier?.name, structDef);
        runtimeStructs.push(runtimeStructOf(structDef));
        // When the define ALSO carries a runtime table expression (the
        // OOP type/instance path), the live table provides each
        // property — emitting flat `companion.O.name` globals too would
        // shadow the table with a stale snapshot after any mutation
        // (`GetVariableWithName` matches the flat dotted key before
        // falling back to the table walk). So only emit the flat
        // property globals for pure data structs with no runtime table.
        if (
          !structDef.modifier?.name &&
          structDef.name?.name !== "$default" &&
          !structDef.variableAssignment?.expression
        ) {
          // Each struct property should be saved as its own dot-accessible variable
          for (const prop of structDef.propertyDefinitions) {
            if (
              prop.expression &&
              !(prop.expression instanceof ObjectExpression) &&
              !(prop.expression instanceof ClosureExpression) &&
              !(prop.expression instanceof VariableReference)
            ) {
              const variableIdentifier = new Identifier(
                structDef.key + prop.key,
              );
              variableIdentifier.debugMetadata = prop.debugMetadata;
              const variableDeclaration = new VariableAssignment({
                assignedExpression: prop.expression,
                isGlobalDeclaration: true,
                isPropertyDeclaration: true,
                variableIdentifier,
              });
              this.AddNewVariableDeclaration(variableDeclaration);
            }
          }
        }
      }
    }

    this.externals = new RecordingMap(() => "externals");

    return runtimeStructs;
  }

  /** Declares the parent types a `define X as T` names that nothing
   *  defines, once generation has declared the story's globals, and returns
   *  their names. `structDecls` are the story's structs in its order. */
  public DeclareImplicitParents(
    structDecls: readonly StructDefinition[],
  ): Set<string> {
    // IMPLICIT parent types — a `define X as T` whose parent `T` is
    // never itself `define`d (e.g. `as character`, a builtin engine
    // type). Register the name as a known global so bare `T` references
    // (`instances(character)`, `character.O`) resolve without a
    // "Cannot find variable" warning. No runtime init is emitted: the
    // child define's `__def` lazily mints the parent table during
    // global-init (and members register into it), so the table always
    // exists by the time content runs.
    const definedTypeNames = new Set<string>();
    for (const [k, v] of this.variableDeclarations) {
      if (v.isDefineDeclaration) {
        definedTypeNames.add(k);
      }
    }
    const implicitParentNames = new Set<string>();
    // Reuse the struct bucket collected above (same parsed nodes — the tree
    // gains no StructDefinitions between collection and here).
    for (const structDef of structDecls) {
      const parentName = structDef.type?.name;
      if (
        parentName &&
        !definedTypeNames.has(parentName) &&
        !this.variableDeclarations.has(parentName)
      ) {
        implicitParentNames.add(parentName);
      }
    }
    for (const parentName of implicitParentNames) {
      // Declaration-only marker (no expression → never reaches the
      // init loop's "must have expression" path; skipped explicitly
      // below). Exists purely so `ResolveVariableWithName` succeeds.
      const va = new VariableAssignment({
        variableIdentifier: new Identifier(parentName),
        isGlobalDeclaration: true,
        isDefineDeclaration: true,
      });
      this.AddNewVariableDeclaration(va);
    }
    return implicitParentNames;
  }

  public amendments: readonly VariableAssignment[] = [];
  private _declaredAmendments = new Set<VariableAssignment>();
  private _declarationPlaces = new Map<VariableAssignment, number>();

  public DeclareAmendment(amendment: VariableAssignment): void {
    this._declaredAmendments.add(amendment);
  }

  public PlaceDeclaration(declaration: VariableAssignment): void {
    this._declarationPlaces.set(declaration, this._declarationPlaces.size);
  }

  public DeclaredGlobals(): Iterable<readonly [string, VariableAssignment]> {
    return inSetupOrder(
      this.variableDeclarations,
      this.amendments.filter((amendment) => this._declaredAmendments.has(amendment)),
      {
        declaresVariable: (name) => this.variableDeclarations.has(name),
        flowNamed: (name) => this._subFlowsByName.get(name),
        placeOf: (declaration) => this._declarationPlaces.get(declaration),
      },
    );
  }

  public CheckStartingValues(): void {
    let places: Map<VariableAssignment, number> | null = null;
    const placeOf = (declaration: VariableAssignment): number => {
      places ??= new Map([...this.DeclaredGlobals()].map(([, declared], place) => [declared, place] as const).reverse());
      return places.get(declaration) ?? Infinity;
    };
    for (const declaration of this.variableDeclarations.values()) {
      if (declaration.isGlobalDeclaration) {
        declaration.CheckStartingValue(this, (source, store) => placeOf(source) < placeOf(store));
      }
    }
  }

  public StartingValueNamedBy(
    reference: VariableReference,
    path: readonly string[] = reference.globalPath,
  ): StartingValue | null {
    const [name, member] = path;
    if (name === undefined || this.WritesField(functionKey(path.join(".")))) return null;
    if (this.NamesLocal(reference)) return null;
    if (this.constants.has(name)) return { name, declarations: [] };
    if (namesStyle(path)) return null;
    if (member !== undefined && this.HoldsDefinition(name, member)) {
      const amendments = this.AmendmentsWriting(name, member, path.slice(2));
      if (path.length > 2 && amendments.length === 0 && !this.ReadsFieldAlong(path)) return null;
      const definition = this.DefinitionNamed(name, member);
      return { name: `${name}.${member}`, declarations: definition ? [definition, ...amendments] : amendments };
    }
    const declaration = this.variableDeclarations.get(rootOverrideKey(name)) ?? this.variableDeclarations.get(name);
    if (!declaration?.isGlobalDeclaration) return null;
    if (!declaration.isDefineDeclaration) return { name, declarations: [declaration] };
    const amendments = this.AmendmentsWriting(name, null, path.slice(1));
    const isHeld = member === undefined ? !declaration.isPreludeDeclaration : amendments.length > 0 || this.ReadsFieldAlong(path);
    if (!isHeld) return null;
    if (declaration.isPreludeDeclaration) return { name, declarations: amendments };
    return declaration.expression ? { name, declarations: [declaration, ...amendments] } : null;
  }

  private NamesLocal(reference: VariableReference): boolean {
    const [name] = reference.path;
    if (name === undefined || name === GLOBALS_TABLE_NAME) return false;
    const variable = this.ResolveVariableWithName(name, reference, reference.place);
    return variable.found && !variable.isGlobal;
  }

  private AmendmentsWriting(kind: string, member: string | null, field: readonly string[]): VariableAssignment[] {
    if (field.length === 0) return [];
    const lineage = this.LineageOf(kind, member);
    return this.amendments.filter((amendment) => {
      const { amends } = amendment;
      if (amends?.type !== kind || !lineage.has(amends.name)) return false;
      const body = writtenBodyOf(amendment);
      return body !== null && writesField(body, field);
    });
  }

  public GivesFirstValue(declaration: VariableAssignment): boolean {
    return !declaration.amends && !(declaration.isDefineDeclaration && this.RestatesBuiltin(declaration));
  }

  private RestatesBuiltin(declaration: VariableAssignment): boolean {
    const { variableName } = declaration;
    if (this.builtinGlobalNames.has(variableName)) return true;
    if ([rootOverrideKey, overriddenBuiltinKey].some((keyOf) => this.variableDeclarations.has(keyOf(variableName)))) return true;
    const { defines: target } = initialReads(declaration);
    return !!target?.member && isBuiltinDefinition(this.definitionFacts, target.kind, target.member);
  }

  private LineageOf(kind: string, member: string | null): Set<string> {
    const lineage = new Set<string>();
    for (let name = member; name && !lineage.has(name); ) {
      lineage.add(name);
      const definition = this.DefinitionNamed(kind, name);
      name = (definition && definitionIn(definition)?.parent) || null;
    }
    return lineage.add(KIND_DEFAULTS);
  }

  public FieldsReadAt([kind, member, ...rest]: FieldPath): HeldRead[] {
    if (typeof kind !== "string") return [];
    const isMember = typeof member === "string" && this.HoldsDefinition(kind, member);
    const root = this.variableDeclarations.get(rootOverrideKey(kind)) ?? this.variableDeclarations.get(kind);
    if (!isMember && !root?.isDefineDeclaration) return [];
    const lineage = this.LineageOf(kind, isMember ? member : null);
    const amended = new Set<string>();
    for (const amendment of this.amendments) {
      const { amends } = amendment;
      if (amends?.type !== kind || !lineage.has(amends.name)) continue;
      const names = amends.mode === "replace" ? null : fieldsAmendedBy(writtenBodyOf(amendment));
      if (!names) return [];
      names.forEach((name) => amended.add(name));
    }
    const fields = new FieldReads(isMember || member === undefined ? rest : [member, ...rest], amended);
    const held: HeldRead[] = [];
    for (const level of lineage) {
      const isRoot = level === KIND_DEFAULTS;
      const holder = isRoot ? root : this.DefinitionNamed(kind, level);
      const body = holder?.isDefineDeclaration ? writtenBodyOf(holder) : null;
      if (!holder || !body) continue;
      const known = fields.reads.length;
      fields.addLevel(body);
      const name = isRoot ? kind : `${kind}.${level}`;
      held.push(...fields.reads.slice(known).map((read) => ({ ...read, holder, name })));
    }
    return held;
  }

  public StartingValueRefusal(reference: VariableReference): StartingValueRefusal {
    const path = reference.globalPath;
    const [name, member] = path;
    if (name === undefined) return "starting-value-builtin";
    const written = path.join(".");
    if (this.WritesField(functionKey(written))) return "starting-value-running";
    if (this.NamesLocal(reference)) return "starting-value-running";
    if (namesStyle(path)) return "starting-value-style";
    const flow = asOrNull(new Path(reference.pathIdentifiers).ResolveFromContext(reference), FlowBase);
    if (flow) return flow.isFunction ? "starting-value-running" : "starting-value-place";
    if (isStdLibFunctionName(written) || isStdLibConstantName(written)) return "starting-value-builtin";
    const declaration = this.variableDeclarations.get(name);
    if (member === undefined) {
      if (isStdLibNamespaceName(name) || declaration?.isPreludeDeclaration) return "starting-value-builtin";
    } else if (hasUndeclaredMembers(name) && !this.HoldsDefinition(name, member)) {
      return "starting-value-not-defined";
    }
    return declaration && !declaration.isGlobalDeclaration ? "starting-value-running" : "starting-value-not-found";
  }

  /** The story's globals in the order the story declared them (#705): each
   *  struct's runtime definition, and `prepare` called for each global with
   *  an initializer (`ProgramResolver.initialize`). */
  public PrepareGlobals(
    implicitParentNames: ReadonlySet<string>,
    runtimeStructs: RuntimeStructDefinition[],
    prepare: (value: VariableAssignment) => void,
    runtimeStructOf: (struct: StructDefinition) => RuntimeStructDefinition,
  ): void {
    this.EachGlobal(
      implicitParentNames,
      runtimeStructs,
      runtimeStructOf,
      (_key, value) => {
        prepare(value);
      },
    );
  }

  /** The globals the story initializes, in the order the story declared
   *  them, for `PrepareGlobals`: each struct a global carries registered and
   *  its runtime definition (`runtimeStructOf`) added to `runtimeStructs`;
   *  and each global with an initializer handed to `initializer`, under its
   *  key. */
  protected EachGlobal(
    implicitParentNames: ReadonlySet<string>,
    runtimeStructs: RuntimeStructDefinition[],
    runtimeStructOf: (struct: StructDefinition) => RuntimeStructDefinition,
    initializer: (key: string, value: VariableAssignment) => void,
  ): void {
    // Global variables are those that are local to the story and marked as global
    for (const [key, value] of new Set(this.DeclaredGlobals())) {
      // Implicit parents are declaration-only (lazily minted by a
      // child's `__def` at runtime), as are the builtin markers of an
      // unseeded compile (DeclareBuiltinGlobals) — nothing to initialize
      // here. A marker is recognized by shape rather than by key so it is
      // skipped under whatever key it ends up holding.
      if (
        implicitParentNames.has(key) ||
        (value.isPreludeDeclaration &&
          !value.expression &&
          !value.structDefinition)
      ) {
        continue;
      }
      if (value.isGlobalDeclaration) {
        // Struct registration — populates `structDefinitions` for the
        // engine's character / UI / asset spec system. A `define` can
        // carry this AND a runtime table expression simultaneously
        // (see VariableAssignment); the struct half never serializes
        // and is compile-time only.
        if (value.structDefinition) {
          this._structDefs.set(key, value.structDefinition);
          runtimeStructs.push(runtimeStructOf(value.structDefinition));
        }
        // Runtime initialization — for ordinary globals AND for
        // `define` tables (which additionally carry a struct above).
        // A pure struct VA (no expression) is intentionally NOT
        // initialized at runtime, matching the legacy behavior.
        if (value.expression) {
          initializer(key, value);
        } else if (!value.structDefinition) {
          // A non-struct global declaration must have an expression. No
          // source makes one without (#1792), but one that does is reported
          // at the declaration and left uninitialized, so the compile still
          // makes a program (#1800).
          this.Error(
            `Global \`${key}\` is declared without a value, so it is not initialized.`,
            value.identifier?.debugMetadata ?? value,
            false,
          );
        }
      }
    }
  }

  /**
   * Register one synthetic global declaration per constant, ordered so that a
   * constant always precedes any constant that references it.
   *
   * Iterates `this.constants` rather than the raw declaration list so a
   * duplicated name registers once (the duplicate is already diagnosed where
   * the map is built). A dependency cycle is reported and the members fall
   * back to source order, so the compile still produces a program.
   */
  /**
   * Names a constant's initializer reads that are NOT themselves constants.
   *
   * A constant may only be built from other constants: constants are
   * initialized ahead of every mutable global, so reading a `store` here would
   * see nil. Such a constant is neither registered nor initialized (the nil
   * arithmetic would throw out of `ResetState` and cost the whole program its
   * bytecode), and `ConstantDeclaration.ResolveWith` reports it.
   */
  /**
   * Constants that could NOT be registered as globals — built from a
   * non-constant, part of a dependency cycle, or reading one of those. They
   * emit no initializer, so their references read nil; each is reported by
   * `ConstantDeclaration.ResolveWith`.
   */
  public unregisterableConstants: Set<string> = new RecordingSet<string>();

  public readonly NonConstantInitializerRefs = (
    constDecl: ConstantDeclaration,
  ): string[] => [
    ...constDecl.referencedNames.filter((name) => !this.constants.has(name)),
    ...constDecl.libraryPaths
      .filter(([library]) => this.HidesLibraryFromConstants(library!))
      .map((path) => path.join(".")),
  ];

  protected readonly RegisterConstantGlobals = (): void => {
    const visited = new Set<string>();
    const onStack = new Set<string>();

    const visit = (name: string): void => {
      if (visited.has(name)) {
        return;
      }
      const constDecl = this.constants.get(name);
      if (!constDecl) {
        return;
      }
      if (onStack.has(name)) {
        this.Error(
          `Circular constant definition: \`${name}\` depends on itself.`,
          constDecl,
          false,
        );
        // Poison EVERY member of the cycle, not just the name we re-entered:
        // registering any of them emits an initializer that reads one of the
        // others before it exists, and the resulting nil arithmetic throws
        // out of `ResetState`, costing the whole program its bytecode.
        for (const member of onStack) {
          this.unregisterableConstants.add(member);
        }
        return;
      }
      onStack.add(name);
      // Emit every constant this one reads first, so its initializer sees a
      // value rather than nil. A self-reference is deliberately NOT filtered
      // out here — walking it is what lets `onStack` detect it.
      const refs = constDecl.dependencies;
      for (const ref of refs) {
        if (this.constants.has(ref)) {
          visit(ref);
        }
      }
      onStack.delete(name);
      visited.add(name);

      // Not registerable if it is built from a non-constant, is a cycle
      // member, or reads a constant that itself failed — each case would
      // otherwise emit an initializer reading an uninitialized global.
      // Dependencies are visited above, so their verdicts are already known.
      const readsUnregisterable = refs.some((ref) =>
        this.unregisterableConstants.has(ref),
      );
      if (
        this.unregisterableConstants.has(name) ||
        readsUnregisterable ||
        this.NonConstantInitializerRefs(constDecl).length > 0
      ) {
        this.unregisterableConstants.add(name);
        return;
      }

      const declaration = new VariableAssignment({
        variableIdentifier: constDecl.identifier!,
        constantExpression: constDecl.expression,
      });
      this.AddNewVariableDeclaration(declaration);
    };

    for (const name of this.constants.keys()) {
      visit(name);
    }
  };

  public readonly ResolveStruct = (
    structName: string,
  ): StructDefinition | null => {
    let struct: StructDefinition | null | undefined =
      this._structDefs.get(structName);
    if (!struct) {
      return null;
    }

    return struct;
  };

  public override readonly Error = (
    message: string,
    source: ParsedObject | DebugMetadata | null | undefined,
    isWarning: boolean | null | undefined,
    // Node that raised the diagnostic (see `ParsedObject.Error`). Defaults to
    // `source` for the direct callers that don't bubble through a parent.
    raiser?: ParsedObject,
    detail?: DiagnosticDetail,
  ) => {
    let errorType: ErrorType = isWarning ? ErrorType.Warning : ErrorType.Error;

    this._hadError = errorType === ErrorType.Error;
    this._hadWarning = errorType === ErrorType.Warning;

    if (this._errorHandler !== null) {
      const sourcePosition =
        source instanceof DebugMetadata ? source : source?.debugMetadata;
      const located = sourcePosition
        ? source instanceof ParsedObject
          ? source
          : null
        : (raiser ?? null);
      const reportRange = located && reportRangeOf(located);
      const hidden = !!located && !reportRange && locatedOnlyByEnclosingFlow(located);
      const reportedAt = reportRange ?? sourcePosition ?? raiser?.debugMetadata;
      resolutionTap()?.diagnostic(
        raiser ?? null,
        message,
        source,
        !!isWarning,
        hidden ? null : (reportedAt ?? null),
        true,
        detail,
      );
      if (hidden) {
        // The only position this diagnostic has is the declaration of the
        // flow around it, which does not point at what it reports, so it is
        // not passed to the handler. It is logged the way the compiler's
        // `getDiagnostic` logs a diagnostic it drops, with the severity and
        // the 0-based position it would have had, so tests and maintainers
        // can still find it. It also still counts above: it sets `hadError`
        // or `hadWarning`.
        const position = reportedAt;
        console.warn(
          "HIDDEN",
          message,
          errorType,
          position?.filePath,
          position ? position.startLineNumber - 1 : 0,
          position ? position.startCharacterNumber - 1 : 0,
          position ? position.endLineNumber - 1 : 0,
          position ? position.endCharacterNumber - 1 : 0,
        );
        return;
      }
      const debugMetadata = reportedAt;
      const metadata = debugMetadata
        ? {
            fileName: debugMetadata.fileName,
            filePath: debugMetadata.filePath,
            startLineNumber: debugMetadata.startLineNumber,
            endLineNumber: debugMetadata.endLineNumber,
            startCharacterNumber: debugMetadata.startCharacterNumber,
            endCharacterNumber: debugMetadata.endCharacterNumber,
          }
        : null;
      this._errorHandler(message, errorType, metadata, detail ?? null);
    } else {
      let sb = "";
      if (source instanceof AuthorWarning) {
        sb += "TODO: ";
        errorType = ErrorType.Information;
      } else if (isWarning) {
        sb += "WARNING: ";
      } else {
        sb += "ERROR: ";
      }

      const debugMetadata =
        source instanceof DebugMetadata ? source : source?.debugMetadata;

      if (debugMetadata != null && debugMetadata.startLineNumber >= 1) {
        if (debugMetadata.fileName != null) {
          sb += `'${debugMetadata.fileName}' `;
        }

        sb += `line ${debugMetadata.startLineNumber}: `;
      }

      sb += message;

      message = sb;
      throw new Error(message);
    }
  };

  public readonly ResetError = (): void => {
    this._hadError = false;
    this._hadWarning = false;
  };

  public readonly IsExternal = (namedFuncTarget: string): boolean =>
    this.externals.has(namedFuncTarget);

  public readonly AddExternal = (decl: ExternalDeclaration): void => {
    if (this.externals.has(decl.name!)) {
      this.Error(
        `Duplicate external definition of \`${decl.name}\``,
        decl,
        false,
      );
    } else if (decl.name) {
      this.externals.set(decl.name, decl);
    }
  };

  protected authoredRootDefineNamed(
    name: string | undefined,
  ): VariableAssignment | null {
    const declared = name
      ? (this.variableDeclarations.get(rootOverrideKey(name)) ??
        this.variableDeclarations.get(name))
      : undefined;
    return declared?.isDefineDeclaration &&
      !declared.isPreludeDeclaration &&
      declared.expression
      ? declared
      : null;
  }

  // Check given symbol type against everything that's of a higher priority in the ordered SymbolType enum (above).
  // When the given symbol type level is reached, we early-out / return.
  public readonly CheckForNamingCollisions = (
    obj: ParsedObject,
    identifier: Identifier,
    symbolType: SymbolType,
  ): void => {
    const declaration: NamedDeclaration =
      symbolType === SymbolType.Arg
        ? {
            authoredKind: "parameter",
            identifier,
            debugMetadata: obj.debugMetadata,
          }
        : obj;
    const collides = (first: NamedDeclaration, second: NamedDeclaration) =>
      reportDuplicateIdentifier({
        name: identifier.name,
        first,
        second,
        raiser: obj,
      });
    const isTypeScoped =
      obj instanceof StructDefinition && obj.isScopedToType;
    // Luau's keywords are reserved for Luau's names: a local, a parameter, a
    // global, a struct and a function. A scene, a branch, a choice or a
    // gather label is the story's own name, diverted to, which its
    // construct's shape recognizes, so it may be any word (`+ (then)`).
    const luauName =
      symbolType === SymbolType.Temp ||
      symbolType === SymbolType.Arg ||
      symbolType === SymbolType.Var ||
      symbolType === SymbolType.Struct ||
      (obj instanceof FlowBase && obj.isFunction);
    if (identifier?.name) {
      for (const part of identifier.name.split(".")) {
        if (luauName && Story.IsReservedKeyword(part)) {
          obj.Error(
            `\`${part}\` cannot be used for the name of a ${declaration.authoredKind} because it's a reserved keyword`,
            identifier?.debugMetadata,
          );
          return;
        }
      }
    }
    const libraryFunction = refusedLibraryFunctionName(declaration);
    if (libraryFunction !== undefined) {
      obj.Error(
        `\`${libraryFunction}\` cannot be used for the name of a ${declaration.authoredKind} because it's a built in function`,
        identifier.debugMetadata,
      );
      return;
    }

    // Top level knots
    const maybeKnotOrFunction = this.ContentWithNameAtLevel(
      identifier?.name || "",
      FlowLevel.Knot,
    );

    const knotOrFunction = asOrNull(maybeKnotOrFunction, FlowBase);

    // Luau-superset semantics: function parameters (Arg) and local
    // variables (Temp) may shadow top-level knot/function names. This
    // matters for closure upvalues — `scanFreeVariables` captures any
    // referenced top-level callable as an upval, which is then
    // prepended to the synthetic closure's parameter list. Original
    // ink errored on parameter/local names colliding with knots; that
    // breaks `local function f() ... concat(...) end` whenever `concat`
    // is itself a top-level function (basic.luau line 4).
    if (
      knotOrFunction &&
      knotOrFunction !== obj &&
      !isTypeScoped &&
      symbolType !== SymbolType.Arg &&
      symbolType !== SymbolType.Temp
    ) {
      if (obj instanceof Stitch) {
        collides(knotOrFunction.firstOfName, obj);
      } else if (
        !(obj instanceof FlowBase && obj.parent === knotOrFunction.parent)
      ) {
        collides(obj, knotOrFunction.firstOfName);
      }
    }

    if (symbolType < SymbolType.Struct) {
      return;
    }

    // A parameter, or a local declared inside a flow, may shadow a global
    // (a `const` or a `store`), as it may shadow a knot or a builtin (see
    // above): references inside its scope read the local. A local at the
    // story's own top level shares the global's scope, so the two still
    // collide.
    const shadowsGlobal =
      symbolType === SymbolType.Arg ||
      (symbolType === SymbolType.Temp && ClosestFlowBase(obj) !== this);
    // The flow a parameter or local is scoped to: a parameter is checked
    // against the flow that declares it.
    const shadowingScope =
      symbolType === SymbolType.Arg ? obj : ClosestFlowBase(obj);

    // Global variable collision
    const constDecl =
      (identifier?.name && this.firstConstantNamed(identifier.name)) || null;
    const earliest = this._firstDeclarations.get(identifier?.name ?? "");
    const global =
      constDecl && earliest && !earliest.isPreludeDeclaration
        ? earliest
        : constDecl;
    if (
      global &&
      global !== obj &&
      !(obj instanceof ConstantDeclaration) &&
      !isTypeScoped &&
      !declaration.isPreludeDeclaration &&
      !shadowsGlobal
    ) {
      collides(global, declaration);
    }

    // Don't check for var->var conflicts because that's handled separately
    // (necessary since checking looks up in a dictionary)
    if (symbolType <= SymbolType.Var) {
      return;
    }

    // Global variable collision
    const varDecl: VariableAssignment | null =
      (identifier?.name && this.variableDeclarations.get(identifier?.name)) ||
      null;
    const define =
      symbolType === SymbolType.SubFlowAndWeave
        ? this.authoredRootDefineNamed(identifier?.name)
        : null;
    if (define) {
      collides(declaration, define);
    } else if (
      varDecl &&
      varDecl !== obj &&
      varDecl.isGlobalDeclaration &&
      varDecl.structDefinition == null &&
      // A ROOT define (`define image with …`) declares a type and has no
      // structDefinition, but it is NOT a plain var — a same-named instance of
      // a DIFFERENT type (e.g. `style.image`) coexists with it (namespaced as a
      // type-scoped singleton; see FlowBase.AddNewVariableDeclaration). Only a
      // genuine plain-var collision should error here.
      !varDecl.isDefineDeclaration &&
      // A parameter or a local in a flow may shadow a global (see above),
      // but a `store` declared in that same flow shares its scope, so the
      // two still collide.
      !(
        shadowsGlobal &&
        (varDecl.isConstantDeclaration ||
          ClosestFlowBase(varDecl) !== shadowingScope)
      )
    ) {
      collides(declaration, varDecl);
    }

    if (symbolType < SymbolType.SubFlowAndWeave) {
      return;
    }

    // Stitches, Choices and Gathers
    // Skip path-resolution shadowing for Arg/Temp: Luau-superset
    // semantics allow function parameters and local variables to
    // shadow any callable, including stitches and gather labels.
    // Closure upvalues are added as synthetic parameters, so without
    // this exception any upval named after a top-level knot or stitch
    // (e.g. a body that references `concat` when there's a
    // `function concat(...)` at file scope) would error here.
    if (symbolType !== SymbolType.Arg && symbolType !== SymbolType.Temp) {
      const path = new Path(identifier);
      const targetContent = path.ResolveFromContext(obj);
      if (targetContent && targetContent !== obj) {
        collides(obj, targetContent);
        return;
      }
    }

    if (symbolType < SymbolType.Arg) {
      return;
    }

    // Arguments to the current flow
    //
    // Luau-superset semantics: function parameters and local
    // variables (`SymbolType.Temp`) may freely shadow each other.
    // `function f(b) local b = 1 end` is valid Luau — the inner
    // `local b` shadows the parameter `b` within its block scope.
    // Same for synthesized upval-as-params on closures (which is
    // how nested `function NAME(b)` declarations lower): an inner
    // `local b` SHOULD shadow the captured-upval parameter, not
    // error. So skip the duplicate-param check entirely for Temp.
    if (symbolType !== SymbolType.Arg && symbolType !== SymbolType.Temp) {
      let flow: FlowBase | null = asOrNull(obj, FlowBase);
      if (!flow) {
        flow = ClosestFlowBase(obj);
      }

      if (flow && flow.hasParameters && flow.args) {
        for (const arg of flow.args) {
          if (arg.identifier?.name === identifier?.name) {
            obj.Error(
              `Duplicate identifier \`${identifier}\`. A parameter named \`${identifier}\` already exists for ${flow.identifier} on ${flow.debugMetadata}`,
              varDecl?.identifier!.debugMetadata,
            );

            return;
          }
        }
      }
    }
  };
}
