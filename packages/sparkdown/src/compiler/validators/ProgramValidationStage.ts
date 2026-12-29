import { rangesMeet, stampOrigin } from "../diagnostics/compilerDiagnostics";
import {
  NO_RULE_DIAGNOSTICS,
  type FastTierDiagnostics,
  type RuleDiagnostics,
} from "../diagnostics/fastTierDiagnostics";
import { oneReportPerKeywordLine } from "../diagnostics/keywordLineDiagnostics";
import type { LoweredStatements } from "../diagnostics/loweringDiagnostics";
import type { PassWorkCounter } from "../diagnostics/passWork";
import { profile } from "../diagnostics/profile";
import { reconcileDiagnostics } from "../diagnostics/reconcileDiagnostics";
import type { SparkdownDocumentRegistry } from "../documents/SparkdownDocumentRegistry";
import type { VariableLiterals } from "../syntax/contextEntries";
import { propSpan } from "../syntax/styleSyntax";
import type { SparkdownCompilerConfig } from "../types/configTypes";
import {
  DiagnosticSeverity,
  type DeferredStoryDiagnostic,
  type DiagnosticOrigin,
} from "../types/diagnosticTypes";
import type { SparkProgram } from "../types/programTypes";
import type { ProjectLocation, ScriptFacts } from "./contracts";
import {
  FAST_TIER_COPY,
  FastTierCopy,
  type FastTierScripts,
} from "./FastTierCopy";
import type { OpaquePass } from "./OpaquePass";
import type { BuiltinTypes } from "./opaque/definitionAnnotationTypes";
import {
  lintGlobalNames,
  type GlobalNameLintsHost,
} from "./opaque/globalNameLints";
import {
  MORPH_ISSUES,
  morphIssuePass,
  type MorphSources,
} from "./opaque/morphIssues";
import { checkSynthFields, type SynthFieldsHost } from "./opaque/synthFields";
import {
  checkTypes,
  type TypeCheckHost,
  type TypeCheckRequest,
} from "./opaque/typeCheck";
import {
  ProjectValidationRunner,
  type CheckStep,
  type PlacedOutcome,
  type ProjectPlace,
  type ValidationScripts,
  type ValidationSession,
} from "./ProjectValidationRunner";
import {
  GROUP_VALIDATORS,
  PASS_SUPPRESSES,
  PROJECT_CHECKS,
  STATEMENT_VALIDATORS,
} from "./registry";
import { ScriptRuleHost } from "./ScriptRuleHost";

export interface ValidationStageHost {
  readonly documents: SparkdownDocumentRegistry;
  readonly config: SparkdownCompilerConfig;
  readonly preludeUri: string;
  builtinTypes(): BuiltinTypes | undefined;
  inherit(base: any, override: any): any;
  lintBuiltinNames(): ReadonlySet<string>;
  builtinGlobalNames(): ReadonlySet<string>;
  displayScriptPath(scriptUri: string, mainUri: string): string;
  scriptFacts(uri: string): ScriptFacts | undefined;
  loweredStatements(uri: string): LoweredStatements | undefined;
  globalFunctionsOf(uri: string, passWork: PassWorkCounter): readonly string[];
  projectPlace(scripts: readonly string[]): ProjectPlace | undefined;
  onMorphIssueCollected(): void;
  validateSynthFields(program: SparkProgram): void;
}

export interface ValidationStageRun {
  readonly program: SparkProgram;
  readonly commit: boolean;
  readonly story: boolean;
  readonly projectScripts: readonly string[];
  readonly variableLiterals: VariableLiterals;
  readonly censusEntries: readonly string[];
  readonly morphSources: MorphSources;
  readonly deferredDiagnostics: readonly DeferredStoryDiagnostic[];
  readonly passSummaries: readonly {
    name: string;
    evaluated: number;
    reused: number;
    ms: number;
  }[];
  readonly session: ValidationSession;
}

function isSuppressedDeferred(
  program: SparkProgram,
  entry: DeferredStoryDiagnostic,
): boolean {
  const rule = entry.suppressIfErrorInLines;
  if (!rule && !entry.suppressIfErrorMeets) return false;
  const list = program.diagnostics?.[entry.uri];
  if (!list) return false;
  return list.some((d) => {
    if (d.severity !== DiagnosticSeverity.Error) return false;
    if (!rule) return rangesMeet(d.range, entry.diagnostic.range);
    if (
      d.range.start.line >= rule.startLine &&
      d.range.start.line <= rule.endLine
    ) {
      return true;
    }
    if (rule.matchMessage !== undefined) {
      const msg = typeof d.message === "string" ? d.message : d.message.value;
      return msg === rule.matchMessage;
    }
    return false;
  });
}

function flushDeferredDiagnostics(
  program: SparkProgram,
  entries: readonly DeferredStoryDiagnostic[],
): void {
  for (const entry of entries) {
    if (isSuppressedDeferred(program, entry)) continue;
    program.diagnostics ??= {};
    (program.diagnostics[entry.uri] ??= []).push(entry.diagnostic);
    if (entry.diagnostic.relatedInformation) {
      for (const info of entry.diagnostic.relatedInformation) {
        const relatedUri = info.location.uri;
        if (relatedUri && relatedUri !== entry.uri) {
          (program.diagnostics[relatedUri] ??= []).push(entry.diagnostic);
        }
      }
    }
  }
}

export class ProgramValidationStage {
  protected readonly _host: ValidationStageHost;
  protected readonly _runner: ProjectValidationRunner;
  protected _profilerId?: string;
  protected _typeCheckRequests = new WeakMap<SparkProgram, TypeCheckRequest>();
  protected _scriptRules = new ScriptRuleHost();
  protected _fastTierCopy = new FastTierCopy(this._scriptRules);
  protected _activeCommit = true;
  protected _activeVariableLiterals: VariableLiterals = new Map();
  protected _activeCensusEntries?: readonly string[];
  protected _activeMorphSources?: MorphSources;
  protected _activeSession?: ValidationSession;
  protected readonly _morphIssues: (program: SparkProgram) => void;

  copyFastTierOverride?: (
    program: SparkProgram,
    base: () => Map<string, FastTierDiagnostics>,
  ) => Map<string, FastTierDiagnostics>;
  typeCheckOverride?: (
    program: SparkProgram,
    base: (program: SparkProgram) => void,
  ) => void;

  constructor(
    host: ValidationStageHost,
    runner = new ProjectValidationRunner(),
  ) {
    this._host = host;
    this._runner = runner;
    this._morphIssues = morphIssuePass({
      documents: { get: (uri) => this._host.documents.get(uri) },
      passWork: () => this._runner.work,
      sources: () => this._activeMorphSources!,
      builtins: () => this._host.config.definitions?.builtins,
      inherit: (base, override) => this._host.inherit(base, override),
      variableLiterals: () => this._activeVariableLiterals,
      previewing: () => !this._activeCommit,
      collected: () => this._host.onMorphIssueCollected(),
      profilerId: () => this._profilerId,
    });
  }

  get profilerId(): string | undefined {
    return this._profilerId;
  }

  set profilerId(value: string | undefined) {
    this._profilerId = value;
  }

  typeCheckRequest(program: SparkProgram): TypeCheckRequest | undefined {
    return this._typeCheckRequests.get(program);
  }

  get lintHost(): GlobalNameLintsHost {
    return {
      documents: this._host.documents,
      passWork: this._runner.work,
      preludeUri: this._host.preludeUri,
      builtinNames: () => this._host.lintBuiltinNames(),
      builtinGlobalNames: () => this._host.builtinGlobalNames(),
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
    const { program, commit, story } = plan;
    const prevCommit = this._activeCommit;
    const prevLiterals = this._activeVariableLiterals;
    const prevCensus = this._activeCensusEntries;
    const prevMorphSources = this._activeMorphSources;
    const prevSession = this._activeSession;
    this._activeCommit = commit;
    this._activeVariableLiterals = plan.variableLiterals;
    this._activeCensusEntries = plan.censusEntries;
    this._activeMorphSources = plan.morphSources;
    this._activeSession = plan.session;

    try {
      this._runner.finishRun(plan.session, {
        program,
        commit,
        initialPasses: plan.passSummaries,
        check: this._host.config.skipValidation
          ? []
          : this.buildCheckSteps(program),
        scripts: () => ({
          ...this.validationScripts(program),
          project: story
            ? this._host.projectPlace([program.uri, ...plan.projectScripts])
            : undefined,
        }),
        locate: (at) => this.locateSpan(at),
        profilerId: this._profilerId,
      });
    } finally {
      this._activeMorphSources = prevMorphSources;
      this._activeSession = prevSession;
      this._activeCommit = prevCommit;
      this._activeVariableLiterals = prevLiterals;
      this._activeCensusEntries = prevCensus;
    }

    flushDeferredDiagnostics(program, plan.deferredDiagnostics);
    for (const [uri, diagnostics] of Object.entries(program.diagnostics ?? {})) {
      program.diagnostics![uri] = oneReportPerKeywordLine(diagnostics, this._host.documents.get(uri), this._host.documents.tree(uri));
    }
  }

  protected buildCheckSteps(program: SparkProgram): CheckStep[] {
    let fastTier = new Map<string, FastTierDiagnostics>();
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
    const runTypeCheck = (target: SparkProgram) => {
      const base = (p: SparkProgram) => {
        const request = checkTypes(this.typeCheckHost, p);
        p.typeNames = request.definitions.typeNames;
        if (this._activeCommit) this._typeCheckRequests.set(p, request);
      };
      if (this.typeCheckOverride) {
        this.typeCheckOverride(target, base);
      } else {
        base(target);
      }
    };
    return [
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
      opaque("synth-fields", "validateSynthFields", () =>
        checkSynthFields(this.synthFieldsHost, program),
      ),
      opaque("typecheck-mode", "validateTypes", () => runTypeCheck(program)),
    ];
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
      luauCache: (uri) => this._host.documents.luauCacheFor(uri),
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
      path: (uri) => this._host.displayScriptPath(uri, program.uri),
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

  protected get synthFieldsHost(): SynthFieldsHost {
    return {
      passWork: this._runner.work,
      profilerId: this._profilerId,
      validateSynthFields: (program) => this._host.validateSynthFields(program),
    };
  }

  protected get typeCheckHost(): TypeCheckHost {
    return {
      documents: this._host.documents,
      passWork: this._runner.work,
      censusEntries: this._activeCensusEntries,
      globalFunctionsOf: (uri) => this._host.globalFunctionsOf(uri, this._runner.work),
      preludeUri: this._host.preludeUri,
      builtinTypes: () => this._host.builtinTypes(),
      definitions: this._host.config.definitions,
      inputs: this._activeSession?.inputs,
      profilerId: this._profilerId,
    };
  }
}
