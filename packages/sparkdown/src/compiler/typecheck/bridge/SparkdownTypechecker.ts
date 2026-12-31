import type { Tree } from "@lezer/common";
import { registerBuiltinGlobals } from "../luau/BuiltinDefinitions";
import { cloneTypeFun, TypeCloner } from "../luau/Clone";
import { errorToString, LuauTypeError, UnknownSymbolContext } from "../luau/Error";
import { equivalentExports } from "./EquivalentExports";
import { accumulateErrors, Frontend } from "../luau/Frontend";
import { Location } from "../luau/Location";
import { checkingUnits, type LuauUnit } from "./LuauDocumentChecker";
import type { LuauDocumentCache } from "./luauDocumentCache";
import { readSparkdownStatements } from "./SparkdownReading";
import { assignedGlobals } from "./storeDeclarations";
import { DocumentDiagnostics, type TypecheckDiagnostic, typeErrorReport } from "./unitDiagnostics";
import { Mode, parseMode, type Module, type SourceModule } from "../luau/Module";
import { Scope } from "../luau/Scope";
import { follow, persist, persistPack, TypeArena, TypeFun } from "../luau/Type";

export interface LuauUnitCheck {
  unit: LuauUnit;
  sourceModule: SourceModule;
  module: Module;
  errors: LuauTypeError[];
  mode: Mode;
}

export function checkLuauUnit(frontend: Frontend, name: string, unit: LuauUnit, defaultMode: Mode, environmentScope?: Scope): LuauUnitCheck {
  readSparkdownStatements(unit.root);
  const hotcomments = unit.kind === "file" ? unit.hotcomments : [];
  const sourceModule: SourceModule = {
    name,
    humanReadableName: name,
    root: unit.root,
    mode: parseMode(hotcomments),
    hotcomments,
    parseErrors: unit.errors.map((e) => new LuauTypeError(e.location, { kind: "SyntaxError", message: e.message }, name)),
  };
  const assigned = unit.kind === "flow" || unit.kind === "definition" || unit.kind === "definitionFunction" ? assignedGlobals(unit.root) : [];
  const result = frontend.checkSourceModule(sourceModule, defaultMode, environmentScope, {}, (_name, scope) => {
    for (const name of assigned) {
      const known = environmentScope?.bindings.get(name);
      if (known) scope.bindings.set(name, known);
    }
  });
  const mode = sourceModule.mode ?? defaultMode;
  const errors = accumulateErrors([...sourceModule.parseErrors, ...result.module.errors]);
  return { unit, sourceModule, module: result.module, errors, mode };
}

interface CachedUnit {
  check: LuauUnitCheck;
  exports?: { scope: Scope; id: number };
}

export interface TypecheckStats {
  checked: number;
  reused: number;
}

export class SparkdownTypechecker {
  private _frontend: Frontend | undefined;
  private programScope: { key: string; scope: Scope } | undefined;
  private cache = new Map<string, CachedUnit>();
  private used = new Set<string>();
  private documentChecks = new Map<string, LuauUnitCheck[]>();
  private nextPreludeId = 0;
  private previousPreludes = new Map<string, { environmentKey: string; mode: Mode; exports: { scope: Scope; id: number } }>();
  stats: TypecheckStats = { checked: 0, reused: 0 };

  get frontend(): Frontend {
    if (!this._frontend) {
      const frontend = new Frontend();
      registerBuiltinGlobals(frontend, frontend.globals);
      this._frontend = frontend;
    }
    return this._frontend;
  }

  beginCompile(programNames: Iterable<string>, definitionNames: Iterable<string> = []): void {
    this.used = new Set();
    this.documentChecks = new Map();
    this.stats = { checked: 0, reused: 0 };
    const globals = this.frontend.globals.globalScope;
    const names = [...new Set(programNames)].sort();
    const types = [...new Set([...names, ...definitionNames])].sort();
    const key = JSON.stringify([names, types]);
    if (this.programScope?.key !== key) {
      const any = this.frontend.builtinTypes.anyType;
      const scope = Scope.child(globals);
      for (const name of names) {
        if (!globals.bindings.has(name)) scope.bindings.set(name, { typeId: any, location: new Location() });
      }
      for (const name of types) {
        if (!globals.lookupType(name)) scope.privateTypeBindings.set(name, new TypeFun(any));
      }
      this.programScope = { key, scope };
    }
  }

  checksOf(uri: string): readonly LuauUnitCheck[] {
    return this.documentChecks.get(uri) ?? [];
  }

  endCompile(): void {
    for (const key of [...this.cache.keys()]) if (!this.used.has(key)) this.cache.delete(key);
    for (const uri of [...this.previousPreludes.keys()]) if (!this.documentChecks.has(uri)) this.previousPreludes.delete(uri);
  }

  checkDocument(uri: string, text: string, tree: Tree, mode: Mode, cache?: LuauDocumentCache): TypecheckDiagnostic[] {
    if (!this.programScope) this.beginCompile([]);
    const program = this.programScope!;
    const published = new DocumentDiagnostics();
    const checks: LuauUnitCheck[] = [];
    this.documentChecks.set(uri, checks);
    const publish = (entry: CachedUnit, unit: LuauUnit) => {
      checks.push(entry.check);
      const parseErrors = new Set(entry.check.sourceModule.parseErrors);
      for (const error of entry.check.errors) {
        if (parseErrors.has(error)) continue;
        const { data } = error;
        const unknownGlobal = data.kind === "UnknownSymbol" && data.context === UnknownSymbolContext.Binding ? data.name : undefined;
        published.add(unit, {
          ...error.location,
          report: typeErrorReport(data.kind, errorToString(error)),
          ...(unknownGlobal === undefined ? {} : { unknownGlobal }),
        });
      }
    };

    const units = checkingUnits(uri, text, tree, cache);
    if ("file" in units) {
      const entry = this.checkUnit(uri, units.file, mode, program.scope, program.key, false);
      publish(entry, units.file);
      published.addCommentDirectives(units.file, entry.check.sourceModule.hotcomments);
      return published.diagnostics;
    }

    const prelude = this.checkUnit(uri, units.prelude, mode, program.scope, program.key, true);
    publish(prelude, units.prelude);
    const exports = prelude.exports!;
    for (const plain of units.flows) {
      const flow = plain.withArms ?? plain;
      publish(this.checkUnit(uri, flow, mode, exports.scope, `prelude ${exports.id}`, false), flow);
    }
    for (const body of units.definitionFunctions) {
      publish(this.checkUnit(uri, body, mode, exports.scope, `prelude ${exports.id}`, false), body);
    }
    const definitionMode = mode === Mode.NoCheck ? mode : Mode.Strict;
    for (const plain of units.definitions) {
      const definition = plain.withArms ?? plain;
      publish(this.checkUnit(uri, definition, definitionMode, exports.scope, `prelude ${exports.id}`, false), definition);
    }
    return published.diagnostics;
  }

  private checkUnit(uri: string, unit: LuauUnit, mode: Mode, environment: Scope, environmentKey: string, isPrelude: boolean): CachedUnit {
    const key = `${uri}\u0000${unit.kind}\u0000${mode}\u0000${environmentKey}\u0000${unit.key}`;
    this.used.add(key);
    const cached = this.cache.get(key);
    if (cached) {
      if (isPrelude) this.previousPreludes.set(uri, { environmentKey, mode, exports: cached.exports! });
      this.stats.reused++;
      return cached;
    }
    this.stats.checked++;
    const check = checkLuauUnit(this.frontend, uri, unit, mode, environment);
    const entry: CachedUnit = { check };
    if (isPrelude) {
      const scope = this.preludeScope(check, environment);
      const previous = this.previousPreludes.get(uri);
      const unchanged = previous?.environmentKey === environmentKey && previous.mode === mode && equivalentExports(previous.exports.scope, scope);
      entry.exports = { scope, id: unchanged ? previous.exports.id : this.nextPreludeId++ };
      this.previousPreludes.set(uri, { environmentKey, mode, exports: entry.exports });
    }
    this.cache.set(key, entry);
    return entry;
  }

  private preludeScope(check: LuauUnitCheck, environment: Scope): Scope {
    const cloner = new TypeCloner(new TypeArena(), this.frontend.builtinTypes);
    const moduleScope = check.module.getModuleScope();
    const scope = Scope.child(environment);
    for (const [symbol, binding] of moduleScope.bindings) {
      const ty = cloner.clone(follow(binding.typeId));
      persist(ty);
      scope.bindings.set(typeof symbol === "string" ? symbol : symbol.name, { typeId: ty, location: new Location() });
    }
    for (const [name, typeFun] of [...moduleScope.exportedTypeBindings, ...moduleScope.privateTypeBindings]) {
      const copy = cloneTypeFun(typeFun, cloner);
      persist(copy.type);
      for (const { defaultValue } of copy.typeParams) if (defaultValue) persist(defaultValue);
      for (const { defaultValue } of copy.typePackParams) if (defaultValue) persistPack(defaultValue);
      scope.privateTypeBindings.set(name, copy);
    }
    return scope;
  }
}
