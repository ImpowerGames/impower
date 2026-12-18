import type { Tree } from "@lezer/common";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import {
  keepCompiledAndLatest,
  materializeMorphChannel,
  prepareMorphChannelBase,
  rebaseMorphChannel,
  type MorphChannelBase,
} from "../../../morph/channel";
import { NUMBERED_SYNTHETIC_NAME } from "../../../program/ProgramSymbols";
import { FAST_TIER_COPY, FastTierCopy, type FastTierScripts } from "../../classes/FastTierCopy";
import {
  ProjectValidationRunner,
  type CheckStep,
  type FieldPass,
  type PlacedOutcome,
  type ProjectPlace,
  type ValidationScripts,
} from "../../classes/ProjectValidationRunner";
import { ScriptRuleHost } from "../../classes/ScriptRuleHost";
import type { SparkdownDocumentRegistry } from "../../classes/SparkdownDocumentRegistry";
import { ASSET_TYPES } from "../../constants/assetTypes";
import {
  contextTypeOrder,
  isMorphNode,
  MORPH_WORDS,
  readWrittenMorphs,
  type MorphScript,
} from "../../morph/collectMorphDiagnostics";
import { SparkdownTypechecker } from "../../typecheck/SparkdownTypechecker";
import type { DiagnosticOrigin } from "../../types/DiagnosticOrigin";
import type { SceneAssetCapture, SceneAssets } from "../../types/SceneAssets";
import type { SparkdownCompilerConfig } from "../../types/SparkdownCompilerConfig";
import { DiagnosticSeverity } from "../../types/SparkDiagnostic";
import type { SparkProgram } from "../../types/SparkProgram";
import type { buildDefinesContext } from "../../utils/buildContextFromStory";
import { stampOrigin } from "../../utils/compilerDiagnostics";
import {
  contextReadsFingerprint,
  holdContextReads,
  recordContextReads,
  type ContextReads,
} from "../../utils/contextReads";
import {
  NO_RULE_DIAGNOSTICS,
  type FastTierDiagnostics,
  type RuleDiagnostics,
} from "../../utils/fastTierDiagnostics";
import { KeywordIndex } from "../../utils/findKeywordNodes";
import { getImageThing } from "../../utils/getImageThing";
import { LANGUAGE_NAME } from "../../utils/languageName";
import type { LoweredStatements } from "../../utils/loweringDiagnostics";
import {
  evaluatedIn,
  topLevelNodeCount,
  type PassWorkCounter,
} from "../../utils/passWork";
import { profile } from "../../utils/profile";
import { propSpan } from "../../utils/propSpan";
import { reconcileDiagnostics } from "../../utils/reconcileDiagnostics";
import {
  collectInlineImages,
  mergeStyleImages,
  styleImageSightings,
  type StyleImageSighting,
} from "../../utils/styleImageConditions";
import type { SynthHost } from "../../utils/synthInspection";
import {
  holdsVariableReads,
  recordVariableReads,
  resolveVariableFields,
  withResolvedFields,
  type VariableFields,
  type VariableLiteral,
  type VariableLiterals,
} from "../../utils/variableLiterals";
import type {
  ProjectInputs,
  ProjectLocation,
  ProjectReadView,
  ScriptFacts,
  WrittenMorphInput,
} from "../contracts";
import type { OpaquePass } from "../OpaquePass";
import {
  GROUP_VALIDATORS,
  PASS_SUPPRESSES,
  PROJECT_CHECKS,
  STATEMENT_VALIDATORS,
} from "../registry";
import { playRefusalIn } from "../statement/startScene";
import { morphTables, type MorphTables } from "../tables/morphs";
import {
  lintGlobalNames,
  type GlobalNameLintsHost,
} from "./globalNameLints";
import { MORPH_ISSUES, morphIssuePass } from "./morphIssues";
import { checkSynthFields, type SynthFieldsHost } from "./synthFields";
import { checkTypes, type TypeCheckHost } from "./typeCheck";

const CANONICAL_SYNTH_NAME = NUMBERED_SYNTHETIC_NAME;

const PLAY_REFUSAL_FIELD: FieldPass = {
  name: "playRefusal",
  fill(program, read) {
    const refusal = playRefusalIn(read);
    if (refusal !== undefined) program.playRefusal = refusal;
  },
};

const cloneSharingVocabularies = <T>(value: T): T => {
  const copies = new Map<object, unknown>();
  const copy = (v: unknown, key?: string): unknown => {
    if (v === null || typeof v !== "object" || key === "attribute_vocabulary") {
      return v;
    }
    const existing = copies.get(v);
    if (existing !== undefined) {
      return existing;
    }
    if (Array.isArray(v)) {
      const out: unknown[] = [];
      copies.set(v, out);
      for (const item of v) {
        out.push(copy(item));
      }
      return out;
    }
    const prototype = Object.getPrototypeOf(v);
    if (prototype !== Object.prototype && prototype !== null) {
      const out = structuredClone(v);
      copies.set(v, out);
      return out;
    }
    const out: Record<string, unknown> = {};
    copies.set(v, out);
    for (const k of Object.keys(v)) {
      Object.defineProperty(out, k, {
        value: copy((v as Record<string, unknown>)[k], k),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    return out;
  };
  return copy(value) as T;
};

interface KeptResults {
  writtenMorphs?: {
    scripts: string;
    variableReads: ReadonlyMap<string, VariableLiteral | null | undefined>;
    morphs: ReadonlyMap<string, WrittenMorphInput>;
  };
  effectiveMorphs?: {
    entries: [string, Record<string, unknown>][];
    signature: string;
  };
  publishedMorphs?: {
    source: Record<string, unknown> | undefined;
    table: Record<string, unknown>;
    placed: ReadonlyMap<string, Record<string, unknown>>;
  };
  imageThings?: {
    names: readonly string[];
    things: { [name: string]: string };
  };
  sceneAssets?: Map<
    string,
    {
      closure: [string, SceneAssetCapture | undefined][];
      functions: [string, boolean][];
      result: SceneAssets;
    }
  >;
  styleImages?: {
    styles: object | undefined;
    variables: string;
    roots: readonly unknown[];
    sightings: ReadonlyMap<
      string,
      { style: unknown; fields: string; sightings: StyleImageSighting[] }
    >;
    inline: ReadonlySet<string>;
    found: ReturnType<typeof mergeStyleImages>;
  };
}

export interface ValidationStageHost {
  readonly documents: SparkdownDocumentRegistry;
  readonly config: SparkdownCompilerConfig;
  readonly preludeUri: string;
  readonly synthHost: SynthHost;
  inherit(base: any, override: any): any;
  lintBuiltinNames(): ReadonlySet<string>;
  displayScriptPath(scriptUri: string, mainUri: string): string;
  scriptFacts(uri: string): ScriptFacts | undefined;
  loweredStatements(uri: string): LoweredStatements | undefined;
  projectPlace(scripts: readonly string[]): ProjectPlace | undefined;
  declaredParentTypes(program: SparkProgram): Set<string>;
  authoredContext(program: SparkProgram): SparkProgram["context"];
  implicitAdded(program: SparkProgram): readonly string[];
  runtimeDefines(
    program: SparkProgram,
  ): Parameters<typeof buildDefinesContext>[0] | undefined;
}

export interface ValidationStageRun {
  readonly program: SparkProgram;
  readonly commit: boolean;
  readonly story: boolean;
  readonly compileThrew: boolean;
  readonly projectScripts: readonly string[];
  readonly flowAssetAccum?: Map<string, SceneAssetCapture>;
  readonly capturedFlowUris?: ReadonlyMap<
    string,
    { rows: readonly { uri: string }[] }
  >;
  readonly variableLiterals: VariableLiterals;
  readonly styleVariables: ReadonlyMap<string, VariableFields>;
  readonly censusEntries: readonly string[];
  readonly populateFiles: () => void;
  readonly warnSharedLuauNames: () => void;
  readonly populateDeclarationLocations: () => void;
  readonly buildContext: () => void;
}

export class ProgramValidationStage {
  protected readonly _host: ValidationStageHost;
  protected readonly _runner: ProjectValidationRunner;
  protected _profilerId?: string;
  protected _typechecker = new SparkdownTypechecker();
  protected _scriptRules = new ScriptRuleHost();
  protected _fastTierCopy = new FastTierCopy(this._scriptRules);
  protected _engineChannelCache?: Map<
    string,
    { source: object; value: { [name: string]: any } }
  >;
  protected _kept: KeptResults = {};
  protected _morphNodes = new WeakMap<
    Tree,
    { starts: number[]; shapes: string[] }
  >();
  protected _morphKeywordNodes = new KeywordIndex<string>(
    "morphSources",
    MORPH_WORDS,
  );
  protected readonly _morphTables: MorphTables;
  protected _morphChannelBases: {
    signature: string;
    reads: ContextReads;
    fingerprint: string;
    holds: (context: NonNullable<SparkProgram["context"]>) => boolean;
    base: MorphChannelBase;
  }[] = [];
  protected _morphSources?: {
    program: SparkProgram;
    scripts: (MorphScript & { uri: string })[];
    signature: string;
    starts: Map<string, number[]>;
  };
  protected _morphWorkStats = {
    basesPrepared: 0,
    looksEvaluated: 0,
    issueCollections: 0,
  };
  protected _activeCommit = true;
  protected _activeVariableLiterals: VariableLiterals = new Map();
  protected _activeCensusEntries?: readonly string[];
  protected readonly _morphIssues: (program: SparkProgram) => void;

  copyFastTierOverride?: (
    program: SparkProgram,
    base: () => Map<string, FastTierDiagnostics>,
  ) => Map<string, FastTierDiagnostics>;
  typeCheckOverride?: (
    program: SparkProgram,
    base: (program: SparkProgram) => void,
  ) => void;

  constructor(host: ValidationStageHost, runner = new ProjectValidationRunner()) {
    this._host = host;
    this._runner = runner;
    this._morphTables = morphTables((base, override) =>
      this._host.inherit(base, override),
    );
    this._morphIssues = morphIssuePass({
      documents: { get: (uri) => this._host.documents.get(uri) },
      passWork: () => this._runner.work,
      sources: (program) => this.morphSources(program),
      builtins: () => this._host.config.definitions?.builtins,
      inherit: (base, override) => this._host.inherit(base, override),
      variableLiterals: () => this._activeVariableLiterals,
      previewing: () => !this._activeCommit,
      collected: () => {
        this._morphWorkStats.issueCollections += 1;
      },
      profilerId: () => this._profilerId,
    });
  }

  get profilerId(): string | undefined {
    return this._profilerId;
  }

  set profilerId(value: string | undefined) {
    this._profilerId = value;
  }

  get runner(): ProjectValidationRunner {
    return this._runner;
  }

  get passWork(): PassWorkCounter {
    return this._runner.work;
  }

  get typechecker(): SparkdownTypechecker {
    return this._typechecker;
  }

  get typecheckStats() {
    return this._typechecker.stats;
  }

  get morphWorkStats() {
    return this._morphWorkStats;
  }

  get lintHost(): GlobalNameLintsHost {
    return {
      documents: this._host.documents,
      passWork: this._runner.work,
      preludeUri: this._host.preludeUri,
      builtinNames: () => this._host.lintBuiltinNames(),
      scriptPath: (uri, mainUri) => this._host.displayScriptPath(uri, mainUri),
      profilerId: this._profilerId,
    };
  }

  scriptRuleDiagnostics(uri: string): RuleDiagnostics {
    const document = this._host.documents.get(uri);
    const tree = document ? this._host.documents.tree(uri) : undefined;
    const facts = this._host.scriptFacts(uri);
    return document && tree && facts
      ? this._scriptRules.diagnostics(document, tree, facts)
      : NO_RULE_DIAGNOSTICS;
  }

  run(plan: ValidationStageRun): void {
    const { program, commit, story, compileThrew } = plan;
    const prevCommit = this._activeCommit;
    const prevLiterals = this._activeVariableLiterals;
    const prevCensus = this._activeCensusEntries;
    this._activeCommit = commit;
    this._activeVariableLiterals = plan.variableLiterals;
    this._activeCensusEntries = plan.censusEntries;

    const opaque = (
      origin: DiagnosticOrigin,
      name: string,
      execute: () => void,
    ): OpaquePass => ({
      name,
      ...(PASS_SUPPRESSES[name] ? { suppresses: PASS_SUPPRESSES[name] } : {}),
      run: () => {
        const before = this._runner.work.peek(name);
        const evaluated = before?.evaluated ?? 0;
        const reused = before?.reused ?? 0;
        execute();
        stampOrigin(program, origin);
        const after = this._runner.work.peek(name);
        return {
          evaluated: (after?.evaluated ?? 0) - evaluated,
          reused: (after?.reused ?? 0) - reused,
        };
      },
    });

    const fill: OpaquePass[] = [
      opaque("files", "populateFiles", plan.populateFiles),
      opaque("shared-luau-names", "warnSharedLuauNames", plan.warnSharedLuauNames),
      opaque(
        "declaration-locations",
        "populateDeclarationLocations",
        plan.populateDeclarationLocations,
      ),
      ...(compileThrew
        ? []
        : [
            opaque("scene-assets", "populateSceneAssets", () =>
              this.populateSceneAssets(
                program,
                commit,
                plan.flowAssetAccum,
                plan.capturedFlowUris,
              ),
            ),
          ]),
      opaque("context", "buildContext", plan.buildContext),
      opaque("engine-channels", "populateEngineChannels", () =>
        this.populateEngineChannels(program, commit),
      ),
      opaque("image-things", "populateImageThings", () =>
        this.populateImageThings(program, commit),
      ),
      opaque("style-images", "populateStyleImages", () =>
        this.populateStyleImages(
          program,
          commit,
          plan.variableLiterals,
          plan.styleVariables,
        ),
      ),
    ];

    const morphChannel: FieldPass = {
      name: "populateMorphChannel",
      fill: (filled, read) => {
        this.populateMorphChannel(filled, read, commit, plan.variableLiterals);
        stampOrigin(filled, "morph-channel");
      },
    };

    let fastTier = new Map<string, FastTierDiagnostics>();
    const runTypeCheck = (target: SparkProgram) => {
      const base = (p: SparkProgram) => checkTypes(this.typeCheckHost, p);
      if (this.typeCheckOverride) {
        this.typeCheckOverride(target, base);
      } else {
        base(target);
      }
    };
    const check: CheckStep[] = this._host.config.skipValidation
      ? []
      : [
          {
            name: FAST_TIER_COPY,
            run: () => {
              const work = this._runner.work.pass(FAST_TIER_COPY, "marks");
              const { evaluated, reused } = work;
              profile("start", this._profilerId, FAST_TIER_COPY, program.uri);
              fastTier = this.copyFastTier(program);
              profile("end", this._profilerId, FAST_TIER_COPY, program.uri);
              return {
                evaluated: work.evaluated - evaluated,
                reused: work.reused - reused,
              };
            },
          },
          ...STATEMENT_VALIDATORS,
          ...PROJECT_CHECKS,
          ...GROUP_VALIDATORS,
          opaque("morphs", MORPH_ISSUES, () => this._morphIssues(program)),
          opaque("lints", "validateLints", () =>
            lintGlobalNames(this.lintHost, program),
          ),
          {
            name: "reconcile",
            reconcile: (placed) => this.reconcile(program, placed, fastTier),
          },
          opaque("types", "validateTypes", () => runTypeCheck(program)),
          opaque("synth-fields", "validateSynthFields", () =>
            checkSynthFields(this.synthFieldsHost, program),
          ),
        ];

    try {
      this._runner.run({
        program,
        commit,
        fill,
        fields: story ? [morphChannel, PLAY_REFUSAL_FIELD] : [morphChannel],
        check,
        scripts: () => ({
          ...this.validationScripts(program),
          project: story
            ? this._host.projectPlace([program.uri, ...plan.projectScripts])
            : undefined,
        }),
        context: () => program.context,
        authored: () => this._host.authoredContext(program),
        locate: (at) => this.locateSpan(at),
        inputs: () =>
          this.projectInputs(program, commit, plan.variableLiterals),
        profilerId: this._profilerId,
      });
    } finally {
      this._morphSources = undefined;
      this._activeCommit = prevCommit;
      this._activeVariableLiterals = prevLiterals;
      this._activeCensusEntries = prevCensus;
    }
  }

  populateSceneAssets(
    program: SparkProgram,
    commit: boolean,
    accum: Map<string, SceneAssetCapture> | undefined,
    flows?: ReadonlyMap<string, { rows: readonly { uri: string }[] }>,
  ): void {
    const work = this._runner.work.pass("populateSceneAssets", "keys");
    if (!accum) {
      return;
    }
    const functionNames = new Set(
      Object.keys(program.functionLocations ?? {}),
    );
    const isInternal = (name: string) =>
      functionNames.has(name) ||
      CANONICAL_SYNTH_NAME.test(name) ||
      name.startsWith("__");
    const addUnique = (list: string[], seen: Set<string>, value: string) => {
      if (!seen.has(value)) {
        seen.add(value);
        list.push(value);
      }
    };
    type Names = {
      image: string[];
      audio: string[];
      layouts: string[];
      loads: string[];
    };
    type Own = Names & {
      capture: SceneAssetCapture;
      successors: string[];
      calls: string[];
      functions: [string, boolean][];
    };
    const NAME_KEYS = ["image", "audio", "layouts", "loads"] as const;
    const own = new Map<string, Own>();
    const ownOf = (name: string): Own | undefined => {
      const known = own.get(name);
      if (known) return known;
      const capture = accum.get(name);
      if (!capture) return undefined;
      const entry: Own = {
        capture,
        image: [],
        audio: [],
        layouts: [],
        loads: [],
        successors: [],
        calls: [],
        functions: [],
      };
      const seen = {
        image: new Set<string>(),
        audio: new Set<string>(),
        layouts: new Set<string>(),
        loads: new Set<string>(),
      };
      for (const beat of capture.beats) {
        for (const key of NAME_KEYS) {
          for (const n of beat[key] ?? []) {
            addUnique(entry[key], seen[key], n);
          }
        }
      }
      const seenSuccessors = new Set<string>();
      const seenCalls = new Set<string>();
      for (const edge of capture.edges) {
        if (edge.target === name) {
          continue;
        }
        if (!edge.call) {
          entry.functions.push([edge.target, functionNames.has(edge.target)]);
        }
        if (edge.call || isInternal(edge.target)) {
          addUnique(entry.calls, seenCalls, edge.target);
        } else {
          addUnique(entry.successors, seenSuccessors, edge.target);
        }
      }
      own.set(name, entry);
      return entry;
    };
    const kept = this._kept.sceneAssets;
    const byName: NonNullable<KeptResults["sceneAssets"]> = new Map();
    const sceneAssets: NonNullable<SparkProgram["sceneAssets"]> = {};
    for (const name of accum.keys()) {
      const previous = kept?.get(name);
      if (
        previous &&
        previous.closure.every(
          ([callee, capture]) => accum.get(callee) === capture,
        ) &&
        previous.functions.every(
          ([target, was]) => functionNames.has(target) === was,
        )
      ) {
        work.reused += 1;
        byName.set(name, previous);
        sceneAssets[name] = previous.result;
        continue;
      }
      const uri = flows?.get(name)?.rows[0]?.uri;
      if (uri) {
        evaluatedIn(work, uri);
      } else {
        work.evaluated += 1;
      }
      const entry = ownOf(name)!;
      const closure: [string, SceneAssetCapture | undefined][] = [
        [name, entry.capture],
      ];
      const functions: [string, boolean][] = [
        [name, functionNames.has(name)],
        ...entry.functions,
      ];
      const names: Names = {
        image: [...entry.image],
        audio: [...entry.audio],
        layouts: [...entry.layouts],
        loads: [...entry.loads],
      };
      const seen = {
        image: new Set(names.image),
        audio: new Set(names.audio),
        layouts: new Set(names.layouts),
        loads: new Set(names.loads),
      };
      let dynamic = entry.capture.dynamic;
      const dynamicBases = [...entry.capture.dynamicBases];
      const visited = new Set<string>([name]);
      const pending = [...entry.calls];
      while (pending.length > 0) {
        const callee = pending.pop()!;
        if (visited.has(callee)) {
          continue;
        }
        visited.add(callee);
        const c = ownOf(callee);
        closure.push([callee, c?.capture]);
        if (!c) {
          continue;
        }
        functions.push(...c.functions);
        for (const key of NAME_KEYS) {
          for (const n of c[key]) {
            addUnique(names[key], seen[key], n);
          }
        }
        if (c.capture.dynamic) {
          dynamic = true;
        }
        for (const b of c.capture.dynamicBases) {
          if (!dynamicBases.includes(b)) {
            dynamicBases.push(b);
          }
        }
        pending.push(...c.calls);
      }
      const result: SceneAssets = {
        kind: isInternal(name) ? "function" : "scene",
        beats: [...entry.capture.beats],
        ...names,
        successors: entry.successors,
        calls: entry.calls,
      };
      if (dynamic) {
        result.dynamic = true;
        if (dynamicBases.length > 0) {
          result.dynamicBases = dynamicBases;
        }
      }
      byName.set(name, { closure, functions, result });
      sceneAssets[name] = result;
    }
    if (commit) {
      this._kept.sceneAssets = byName;
    }
    program.sceneAssets = sceneAssets;
  }

  protected populateEngineChannels(
    program: SparkProgram,
    commit: boolean,
  ): void {
    const uri = program.uri;
    profile("start", this._profilerId, "populateEngineChannels", uri);
    const channels = (this._engineChannelCache ??= new Map());
    const work = this._runner.work.pass("populateEngineChannels", "keys");
    const channelFor = (
      type: string,
      derive: (structs: { [name: string]: any }) => { [name: string]: any },
    ) => {
      const source = program.context?.[type];
      if (!source) {
        return undefined;
      }
      const hit = channels.get(type);
      const names = Object.keys(source);
      if (hit && hit.source === source) {
        work.reused += names.length;
        return hit.value;
      }
      if (!hit) {
        work.evaluated += names.length;
        const value = derive(source);
        if (commit) channels.set(type, { source, value });
        return value;
      }
      const changed: { [name: string]: any } = {};
      for (const name of names) {
        if (
          !Object.hasOwn(hit.source, name) ||
          hit.source[name] !== source[name]
        ) {
          Object.defineProperty(changed, name, {
            value: source[name],
            writable: true,
            enumerable: true,
            configurable: true,
          });
        }
      }
      const fresh = derive(changed);
      const value: { [name: string]: any } = {};
      for (const name of names) {
        const evaluated = Object.hasOwn(fresh, name);
        work[evaluated ? "evaluated" : "reused"] += 1;
        Object.defineProperty(value, name, {
          value: evaluated ? fresh[name] : hit.value[name],
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
      if (commit) channels.set(type, { source, value });
      return value;
    };
    const layouts = channelFor("layout", structuredClone);
    if (layouts) {
      program.layouts = layouts;
    }
    const screens = channelFor("screen", structuredClone);
    if (screens) {
      program.screens = screens;
    }
    const components = channelFor("component", structuredClone);
    if (components) {
      program.components = components;
    }
    const styles = channelFor("style", structuredClone);
    if (styles) {
      program.styles = styles;
    }
    for (const type of ASSET_TYPES) {
      const assets = channelFor(type, cloneSharingVocabularies);
      if (assets) {
        program.assets ??= {};
        program.assets[type] = assets;
      }
    }
    profile("end", this._profilerId, "populateEngineChannels", uri);
  }

  protected populateImageThings(
    program: SparkProgram,
    commit: boolean,
  ): void {
    const work = this._runner.work.pass("populateImageThings", "keys");
    const names: string[] = [];
    for (const type of ["image", "layeredimage", "filteredimage"]) {
      for (const name of Object.keys(program.context?.[type] ?? {})) {
        names.push(name);
      }
    }
    const kept = this._kept.imageThings;
    if (
      kept &&
      kept.names.length === names.length &&
      kept.names.every((name, i) => name === names[i])
    ) {
      work.reused += names.length;
      program.imageThings = kept.things;
      return;
    }
    const things: { [name: string]: string } = {};
    for (const name of names) {
      const known = kept && Object.hasOwn(kept.things, name);
      work[known ? "reused" : "evaluated"] += 1;
      Object.defineProperty(things, name, {
        value: known ? kept.things[name] : getImageThing(name),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    if (commit) {
      this._kept.imageThings = { names, things };
    }
    program.imageThings = things;
  }

  protected resolvedStyleVariables(
    styles: { [name: string]: any } | undefined,
    variableLiterals: VariableLiterals,
    styleVariables: ReadonlyMap<string, VariableFields>,
  ): [name: string, fields: Record<string, unknown>][] {
    if (!styles || styleVariables.size === 0) return [];
    const valueOrRuntimePicture = (variable: string) => {
      const value = variableLiterals.get(variable);
      return value === null ? true : value;
    };
    const found: [string, Record<string, unknown>][] = [];
    for (const [name, fields] of styleVariables) {
      if (!Object.hasOwn(styles, name)) continue;
      const resolved = resolveVariableFields(fields, valueOrRuntimePicture);
      if (resolved) found.push([name, resolved]);
    }
    return found;
  }

  protected populateStyleImages(
    program: SparkProgram,
    commit: boolean,
    variableLiterals: VariableLiterals,
    styleVariables: ReadonlyMap<string, VariableFields>,
  ): void {
    const work = this._runner.work.pass("populateStyleImages", "keys");
    const keys =
      Object.keys(program.context?.["style"] ?? {}).length +
      this.sparkleKeys(program);
    const styles = program.context?.["style"];
    const resolved = this.resolvedStyleVariables(
      styles,
      variableLiterals,
      styleVariables,
    );
    const variables = JSON.stringify(resolved);
    const sparkle = program.sparkle;
    const kinds = [sparkle?.layouts, sparkle?.screens, sparkle?.components];
    const roots = kinds
      .flatMap((trees) => Object.entries(trees ?? {}))
      .flat();
    const kept = this._kept.styleImages;
    const sameRoots =
      !!kept &&
      kept.roots.length === roots.length &&
      kept.roots.every((root, i) => root === roots[i]);
    let found: ReturnType<typeof mergeStyleImages>;
    if (
      kept &&
      kept.styles === styles &&
      kept.variables === variables &&
      sameRoots
    ) {
      work.reused += keys;
      found = kept.found;
    } else {
      const fieldsOf = new Map(resolved);
      const sightings = new Map<
        string,
        { style: unknown; fields: string; sightings: StyleImageSighting[] }
      >();
      for (const [name, style] of Object.entries(styles ?? {})) {
        const fields = fieldsOf.get(name);
        const fieldsKey = fields ? JSON.stringify(fields) : "";
        const held = kept?.sightings.get(name);
        if (held && held.style === style && held.fields === fieldsKey) {
          work.reused += 1;
          sightings.set(name, held);
          continue;
        }
        work.evaluated += 1;
        sightings.set(name, {
          style,
          fields: fieldsKey,
          sightings: styleImageSightings(
            name,
            fields ? withResolvedFields(style, fields) : style,
          ),
        });
      }
      const inline = sameRoots ? kept!.inline : collectInlineImages(kinds);
      work[sameRoots ? "reused" : "evaluated"] += this.sparkleKeys(program);
      found = mergeStyleImages(
        [...sightings.values()].map((entry) => entry.sightings),
      );
      for (const name of inline) {
        found[name] ??= {};
      }
      if (commit) {
        this._kept.styleImages = {
          styles,
          variables,
          roots,
          sightings,
          inline,
          found,
        };
      }
    }
    if (Object.keys(found).length > 0) {
      program.styleImages = found;
    } else {
      delete program.styleImages;
    }
  }

  protected sparkleKeys(program: SparkProgram): number {
    let keys = 0;
    for (const kind of ["layouts", "screens", "components"] as const) {
      keys += Object.keys(program.sparkle?.[kind] ?? {}).length;
    }
    return keys;
  }

  protected morphSources(program: SparkProgram): {
    scripts: (MorphScript & { uri: string })[];
    signature: string;
    starts: Map<string, number[]>;
  } {
    if (this._morphSources?.program === program) {
      return this._morphSources;
    }
    const scripts: (MorphScript & { uri: string })[] = [];
    const parts: string[] = [];
    const starts = new Map<string, number[]>();
    const work = this._runner.work.pass("morphSources", "top-level nodes");
    for (const scriptUri of Object.keys(program.scripts)) {
      const doc = this._host.documents.get(scriptUri);
      const tree = doc && this._host.documents.tree(scriptUri);
      if (!doc || !tree) continue;
      let found = this._morphNodes.get(tree);
      if (found) {
        work.reused += topLevelNodeCount(tree);
      } else {
        const read = (from: number, to: number) => doc.read(from, to);
        const nodes = this._morphKeywordNodes.get(
          this._runner.work,
          scriptUri,
          tree,
          doc.read(0, doc.length),
          (node) => isMorphNode(node, read),
          (node) => {
            const shape: string[] = [];
            const cursor = node.cursor();
            do {
              shape.push(
                `${cursor.type.id}:${cursor.from - node.from}:${cursor.to - node.from}`,
              );
            } while (cursor.next() && cursor.from < node.to);
            return `N${shape.join(",")}\u0001${doc.read(node.from, node.to)}`;
          },
        );
        found = {
          starts: nodes.map((node) => node.from),
          shapes: nodes.map((node) => node.value),
        };
        this._morphNodes.set(tree, found);
      }
      if (found.starts.length === 0) continue;
      scripts.push({
        uri: scriptUri,
        read: (from, to) => doc.read(from, to),
        position: (offset) => doc.positionAt(offset),
        tree,
      });
      starts.set(scriptUri, found.starts);
      parts.push(`U${scriptUri}`, ...found.shapes);
    }
    this._morphSources = {
      program,
      scripts,
      signature: parts.join("\u0000"),
      starts,
    };
    return this._morphSources;
  }

  protected writtenMorphs(
    program: SparkProgram,
    commit: boolean,
    variableLiterals: VariableLiterals,
  ): ReadonlyMap<string, WrittenMorphInput> {
    const { scripts, signature } = this.morphSources(program);
    const cached = this._kept.writtenMorphs;
    if (
      cached &&
      cached.scripts === signature &&
      holdsVariableReads(variableLiterals, cached.variableReads)
    ) {
      return cached.morphs;
    }
    const variables = recordVariableReads(variableLiterals);
    const morphs = new Map<string, WrittenMorphInput>();
    for (const morph of readWrittenMorphs(scripts, variables.lookup)) {
      if (!morph.name) continue;
      const parentNode = getDescendent("LuauDefineParentName", morph.node);
      const script = scripts.find((s) => s.uri === morph.uri)!;
      const parent = parentNode
        ? script.read(parentNode.from, parentNode.to).trim()
        : "";
      morphs.set(morph.name, {
        own: morph.own.struct,
        parent: parent || (morphs.get(morph.name)?.parent ?? ""),
      });
    }
    if (commit) {
      this._kept.writtenMorphs = {
        scripts: signature,
        variableReads: variables.reads,
        morphs,
      };
    }
    return morphs;
  }

  protected effectiveMorphs(
    program: SparkProgram,
    read: ProjectReadView,
    commit: boolean,
    variableLiterals: VariableLiterals,
  ) {
    const morphs = new Map<string, Record<string, unknown>>();
    const placed = new Map<string, Record<string, unknown>>();
    for (const name of this.writtenMorphs(
      program,
      commit,
      variableLiterals,
    ).keys()) {
      const fields = read.get(this._morphTables.effective, name);
      if (fields) morphs.set(name, fields);
      const entry = read.get(this._morphTables.placed, name);
      if (entry) placed.set(name, entry);
    }
    const entries = [...morphs];
    const kept = this._kept.effectiveMorphs;
    const same =
      kept &&
      kept.entries.length === entries.length &&
      kept.entries.every(
        ([name, fields], i) =>
          name === entries[i]![0] && fields === entries[i]![1],
      );
    const signature = same ? kept.signature : JSON.stringify(entries);
    if (commit) {
      this._kept.effectiveMorphs = { entries, signature };
    }
    return { morphs, placed, signature };
  }

  protected morphChannelBase(
    context: NonNullable<SparkProgram["context"]>,
    morphs: ReadonlyMap<string, Record<string, unknown>>,
    signature: string,
    commit: boolean,
  ): { base: MorphChannelBase; prepared: boolean } {
    const bases = this._morphChannelBases;
    const written = bases.filter((entry) => entry.signature === signature);
    let found = written.find((entry) => entry.holds(context));
    if (!found) {
      found = written.find(
        (entry) =>
          entry.fingerprint === contextReadsFingerprint(context, entry.reads),
      );
      if (found) {
        rebaseMorphChannel(found.base, context);
        found.holds = holdContextReads(context, found.reads);
      }
    }
    const prepared = !found;
    if (!found) {
      const { view, reads } = recordContextReads(context);
      const base = prepareMorphChannelBase(morphs, view);
      found = {
        signature,
        reads,
        fingerprint: contextReadsFingerprint(context, reads),
        holds: holdContextReads(context, reads),
        base,
      };
      this._morphWorkStats.basesPrepared += 1;
    }
    this._morphChannelBases = keepCompiledAndLatest(bases, found, !commit);
    return { base: found.base, prepared };
  }

  protected populateMorphChannel(
    program: SparkProgram,
    read: ProjectReadView,
    commit: boolean,
    variableLiterals: VariableLiterals,
  ): void {
    const context = program.context;
    if (!context) return;
    const uri = program.uri;
    profile("start", this._profilerId, "populateMorphChannel", uri);
    const {
      morphs: effective,
      placed,
      signature,
    } = this.effectiveMorphs(program, read, commit, variableLiterals);
    if (placed.size > 0) {
      const source = context["morph"];
      const kept = this._kept.publishedMorphs;
      if (
        kept &&
        kept.source === source &&
        kept.placed.size === placed.size &&
        [...placed].every(([name, entry]) => kept.placed.get(name) === entry)
      ) {
        context["morph"] = kept.table;
      } else {
        const morphs = { ...source };
        for (const [name, entry] of placed) morphs[name] = entry;
        context["morph"] = morphs;
        if (commit) {
          this._kept.publishedMorphs = { source, table: morphs, placed };
        }
      }
    }
    delete program.imageSizeRequests;
    const channelWork = this._runner.work.pass("populateMorphChannel", "keys");
    const bindingWork = this._runner.work.pass("morphBindings", "keys");
    const rowWork = this._runner.work.pass("morphImpliedRows", "keys");
    if (effective.size === 0) {
      delete program.morphs;
    } else {
      const { base, prepared } = this.morphChannelBase(
        context,
        effective,
        signature,
        commit,
      );
      channelWork[prepared ? "evaluated" : "reused"] += effective.size;
      const {
        channel,
        warnings,
        imageSizeRequests,
        evaluatedLooks,
        reusedLooks,
        evaluatedRows,
        reusedRows,
      } = materializeMorphChannel(base, context, !commit);
      bindingWork.evaluated += evaluatedLooks;
      bindingWork.reused += reusedLooks;
      rowWork.evaluated += evaluatedRows;
      rowWork.reused += reusedRows;
      this._morphWorkStats.looksEvaluated += evaluatedLooks;
      program.morphs = channel;
      if (imageSizeRequests.length > 0) {
        program.imageSizeRequests = imageSizeRequests;
      }
      for (const warning of warnings) {
        const range = {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 0 },
        };
        ((program.diagnostics ??= {})[warning.uri] ??= []).push({
          range,
          severity: DiagnosticSeverity.Warning,
          message: { kind: "markdown", value: warning.message },
          source: LANGUAGE_NAME,
        });
      }
    }
    profile("end", this._profilerId, "populateMorphChannel", uri);
  }

  protected copyFastTier(
    program: SparkProgram,
  ): Map<string, FastTierDiagnostics> {
    const base = () =>
      this._fastTierCopy.copy(
        program,
        this.fastTierScripts(program),
        this._runner.work,
      );
    return this.copyFastTierOverride
      ? this.copyFastTierOverride(program, base)
      : base();
  }

  protected fastTierScripts(program: SparkProgram): FastTierScripts {
    return {
      uris: Object.keys(program.scripts),
      document: (uri) => this._host.documents.get(uri),
      tree: (uri) => this._host.documents.tree(uri),
      validations: (uri) => this._host.documents.annotations(uri).validations,
      facts: (uri) => this._host.scriptFacts(uri),
      lowered: (uri) => this._host.loweredStatements(uri),
      luau: (uri) => uri !== this._host.preludeUri,
    };
  }

  protected reconcile(
    program: SparkProgram,
    placed: readonly PlacedOutcome[],
    fastTier: ReadonlyMap<string, FastTierDiagnostics>,
  ): void {
    const { diagnostics, colors } = reconcileDiagnostics(
      program.diagnostics ?? {},
      placed,
      {
        fastTier,
        document: (uri) => this._host.documents.get(uri),
      },
    );
    if (program.diagnostics || Object.keys(diagnostics).length > 0) {
      program.diagnostics = diagnostics;
    }
    for (const [uri, ranges] of Object.entries(colors)) {
      program.colorAnnotations ??= {};
      program.colorAnnotations[uri] = [
        ...(program.colorAnnotations[uri] ?? []),
        ...ranges,
      ];
    }
  }

  protected validationScripts(program: SparkProgram): ValidationScripts {
    return {
      uris: Object.keys(program.scripts),
      document: (uri) => this._host.documents.get(uri),
      tree: (uri) =>
        this._host.documents.get(uri)
          ? this._host.documents.tree(uri)
          : undefined,
      annotations: (uri, name) =>
        (
          this._host.documents.annotations(uri) as unknown as Record<
            string,
            ReturnType<ValidationScripts["annotations"]>
          >
        )[name],
    };
  }

  protected locateSpan(at: object): ProjectLocation | undefined {
    const span = propSpan(at);
    if (!span?.file || span.file === this._host.preludeUri) return undefined;
    return { uri: span.file, from: span.from, to: span.to };
  }

  protected projectInputs(
    program: SparkProgram,
    commit: boolean,
    variableLiterals: VariableLiterals,
  ): ProjectInputs {
    return {
      functionLocations: program.functionLocations,
      sceneLocations: program.sceneLocations,
      knotLocations: program.knotLocations,
      sparkle: program.sparkle,
      morphs: program.morphs,
      context: this._host.authoredContext(program),
      contextTypeOrder: contextTypeOrder(program.context),
      definitions: this._host.config.definitions,
      declaredParentTypes: this._host.declaredParentTypes(program),
      implicitNames: this.implicitNames(program),
      writtenMorphs: this.writtenMorphs(program, commit, variableLiterals),
    };
  }

  protected implicitNames(
    program: SparkProgram,
  ): Map<string, Map<number, string[]>> {
    const byType = new Map<string, Map<number, string[]>>();
    for (const key of this._host.implicitAdded(program)) {
      const at = key.indexOf("/");
      const type = key.slice(0, at);
      const name = key.slice(at + 1);
      let byLength = byType.get(type);
      if (!byLength) byType.set(type, (byLength = new Map()));
      let names = byLength.get(name.length);
      if (!names) byLength.set(name.length, (names = []));
      names.push(name);
    }
    for (const byLength of byType.values()) {
      for (const names of byLength.values()) names.sort();
    }
    return byType;
  }

  protected get synthFieldsHost(): SynthFieldsHost {
    return {
      ...this._host.synthHost,
      passWork: this._runner.work,
      preludeUri: this._host.preludeUri,
      runtimeDefines: (program) => this._host.runtimeDefines(program),
      profilerId: this._profilerId,
    };
  }

  protected get typeCheckHost(): TypeCheckHost {
    return {
      documents: this._host.documents,
      passWork: this._runner.work,
      typechecker: this._typechecker,
      censusEntries: this._activeCensusEntries,
      preludeUri: this._host.preludeUri,
      profilerId: this._profilerId,
    };
  }
}
