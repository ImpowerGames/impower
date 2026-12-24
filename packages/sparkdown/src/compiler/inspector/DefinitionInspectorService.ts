import type { TextDocumentContentChangeEvent } from "vscode-languageserver-textdocument";
import type { EditDefinitionParams, InspectDefinitionParams } from "../messages/inspectionMessages";
import type { InspectDefinitionResponse } from "../types/inspectionTypes";
import type { SparkdownDocument } from "../documents/SparkdownDocument";
import type { SparkdownDocumentRegistry } from "../documents/SparkdownDocumentRegistry";
import { DiagnosticSeverity } from "../types/diagnosticTypes";
import { LANGUAGE_NAME } from "../types/documentTypes";
import {
  SYNTH_TYPE,
  type DefinitionDeclaration,
  type DefinitionEditResult,
  type DefinitionPoint,
  type DefinitionResolver,
  type InspectSynthParams,
  type InspectSynthResponse,
  type SynthCadence,
  type SynthDeclaration,
  type SynthHost,
  type SynthValues,
  type TypedDefinitionResolver,
} from "../types/inspectionTypes";
import type { DefineSite, SparkProgram } from "../types/programTypes";
import { getContextEntry } from "../syntax/contextEntries";
import { synthsByBlock, type SynthsByBlock, type WrittenAmendment } from "./synthsByBlock";
import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import { defineDeclarationAt, mapDeclarationStart } from "./definitionDeclarationAt";
import { defineNodeAt, definitionFieldSources, planDefinitionEdits } from "./definitionFieldSources";
import {
  asSynthDeclaration,
  declarationKind,
  defineError,
  inheritedSynthError,
  invalidSynth,
  otherBlockError,
  synthBinding,
  synthParentBinding,
} from "./synthInspection";

export interface DefinitionInspectionContext {
  readonly documents: SparkdownDocumentRegistry;
  readonly programs: readonly SparkProgram[];
  resolve: DefinitionResolver;
  currentPrograms(uri: string): SparkProgram[];
  declarationError(declaration: DefinitionDeclaration, document: SparkdownDocument, program?: SparkProgram): string | undefined;
  declarationId(uri: string, start: { line: number; character: number }, allocate: boolean): number | undefined;
}

export interface DefinitionInspection {
  noun: string;
  inspect(point: DefinitionPoint, context: DefinitionInspectionContext): InspectDefinitionResponse;
}

export interface DefinitionInspectorHost extends SynthHost {
  readonly documents: SparkdownDocumentRegistry;
  readonly preludeUri: string;
  filesEpoch(): number;
  dialogueDefaults(): Record<string, unknown> | undefined;
}

export class DefinitionInspectorService {
  protected readonly _host: DefinitionInspectorHost;

  protected _inspections = new Map<string, DefinitionInspection>();

  protected _definitionDeclarationIds = new Map<
    string,
    { type: string; line: number; character: number; id: number }[]
  >();

  protected _nextDefinitionDeclarationId = 0;

  protected readonly _synthInspection: DefinitionInspection = {
    noun: "synth",
    inspect: (point, { programs, resolve }) =>
      this.inspectSynth(point, programs, resolve),
  };

  constructor(
    host: DefinitionInspectorHost,
    protected readonly _synthValues: (program: SparkProgram) => SynthValues | undefined = () => undefined,
  ) {
    this._host = host;
  }

  registerInspection(type: string, inspection: DefinitionInspection): () => void {
    this._inspections.set(type, inspection);
    return () => {
      if (this._inspections.get(type) === inspection) {
        this._inspections.delete(type);
      }
    };
  }

  resetDocument(uri: string) {
    this._definitionDeclarationIds.delete(uri);
  }

  mapDocumentChanges(
    uri: string,
    contentChanges: readonly TextDocumentContentChangeEvent[],
  ) {
    const known = this._definitionDeclarationIds.get(uri);
    if (!known) return;
    const mapped = known.flatMap((entry) => {
      let position: { line: number; character: number } | null = entry;
      for (const change of contentChanges) {
        position = position && mapDeclarationStart(position, change);
      }
      return position ? [{ ...position, type: entry.type, id: entry.id }] : [];
    });
    this._definitionDeclarationIds.set(uri, mapped);
  }

  protected definitionDeclarationId(
    type: string,
    uri: string,
    start: { line: number; character: number },
    allocate: boolean,
  ) {
    const known = this._definitionDeclarationIds.get(uri) ?? [];
    const entry = known.find(
      (candidate) =>
        candidate.type === type &&
        candidate.line === start.line &&
        candidate.character === start.character,
    );
    if (entry || !allocate) return entry?.id;
    const id = ++this._nextDefinitionDeclarationId;
    this._definitionDeclarationIds.set(uri, [
      ...known,
      { type, line: start.line, character: start.character, id },
    ]);
    return id;
  }

  protected inspectionFor(type: string): DefinitionInspection | undefined {
    return type === SYNTH_TYPE
      ? this._synthInspection
      : this._inspections.get(type);
  }

  protected currentPrograms(
    uri: string,
    programs: Iterable<SparkProgram>,
  ): SparkProgram[] {
    const documents = this._host.documents;
    const document = documents.get(uri);
    if (!document) return [];
    const filesEpoch = this._host.filesEpoch();
    return Array.from(programs).filter(
      (candidate) =>
        Object.hasOwn(candidate.scripts, uri) &&
        candidate.filesEpoch === filesEpoch &&
        candidate.scripts[uri] === document.version &&
        Object.entries(candidate.scripts).every(
          ([script, version]) => documents.get(script)?.version === version,
        ),
    );
  }

  inspectDefinition(
    { type, ...point }: InspectDefinitionParams,
    programs: Iterable<SparkProgram>,
    resolve: TypedDefinitionResolver,
  ): InspectDefinitionResponse {
    const inspection = this.inspectionFor(type);
    if (!inspection) return { target: null };
    const choices = Array.from(programs);
    return inspection.inspect(point, {
      documents: this._host.documents,
      programs: choices,
      resolve: (program, binding) => resolve(type, program, binding),
      currentPrograms: (uri) => this.currentPrograms(uri, choices),
      declarationError: (declaration, document, program) =>
        defineError(this._host, declaration, document, program)?.message,
      declarationId: (uri, start, allocate) =>
        this.definitionDeclarationId(type, uri, start, allocate),
    });
  }

  inspectSynth(
    params: InspectSynthParams,
    programs: Iterable<SparkProgram>,
    resolve: (
      program: SparkProgram,
      binding: string,
    ) => Record<string, unknown> | undefined,
  ): InspectSynthResponse {
    const response = this.resolveSynthTarget(params, programs, resolve);
    const { uri, line } = params;
    if (response.target) {
      return {
        ...response,
        target: {
          ...response.target,
          declarationId: this.definitionDeclarationId(
            SYNTH_TYPE,
            uri,
            response.target.range.start,
            true,
          ),
        },
      };
    }
    if (response.rejected || response.compileUri) return response;
    return this.unresolvedSynthFallback(uri, line, response);
  }

  private unresolvedSynthFallback(
    uri: string,
    line: number,
    fallback: InspectSynthResponse,
  ): InspectSynthResponse {
    const documents = this._host.documents;
    const document = documents.get(uri);
    const tree = documents.tree(uri);
    const found =
      document && tree ? defineDeclarationAt(document, tree, line) : null;
    if (!found || found.kind != null || found.name === SYNTH_TYPE) {
      return fallback;
    }
    const declarationId = this.definitionDeclarationId(
      SYNTH_TYPE,
      uri,
      found.range.start,
      false,
    );
    if (declarationId == null) return fallback;
    return {
      target: {
        ...found,
        declarationId,
        diagnostic: "The synth definition is incomplete.",
        unresolved: true,
      },
    };
  }

  private missingSynthDeclarationResponse(
    selection: DefinitionDeclaration,
    document: SparkdownDocument,
    program: SparkProgram | undefined,
    resolving: SparkProgram | undefined,
    compileUri: string,
  ): InspectSynthResponse {
    if (!selection.kind) return { target: null };
    const missing = !program || declarationKind(selection, program) === "missing";
    if (!missing) return { target: null };
    if (!program || (resolving && resolving !== program)) {
      return { target: null, compileUri };
    }
    const diagnostic =
      defineError(this._host, selection, document, program)?.message ??
      `The parent "${selection.parent}" does not resolve to a synth.`;
    return { target: { ...selection, diagnostic, unresolved: true } };
  }

  private synthHintFor(
    declaration: SynthDeclaration,
    diagnostic: string | undefined,
    synth: Record<string, unknown> | undefined,
  ): string | undefined {
    const frequency = synth?.["frequency"];
    if (
      !diagnostic &&
      declaration.property === "frequency" &&
      typeof frequency === "number" &&
      Number.isFinite(frequency)
    ) {
      return `Set pitch = { frequency = ${frequency} } to change the base pitch.`;
    }
    return undefined;
  }

  private synthCadenceFor(program: SparkProgram): SynthCadence | undefined {
    const dialogue =
      getContextEntry(program.context, "typewriter", "dialogue") ??
      this._host.dialogueDefaults();
    if (
      typeof dialogue?.letter_pause === "number" &&
      typeof dialogue?.min_syllable_length === "number"
    ) {
      return {
        letter_pause: dialogue.letter_pause,
        min_syllable_length: dialogue.min_syllable_length,
      };
    }
    return undefined;
  }

  private buildResolvedSynthResponse(
    declaration: SynthDeclaration,
    document: SparkdownDocument,
    tree: NonNullable<ReturnType<SparkdownDocumentRegistry["tree"]>>,
    program: SparkProgram,
    ownError: string | undefined,
    resolve: (
      program: SparkProgram,
      binding: string,
    ) => Record<string, unknown> | undefined,
  ): InspectSynthResponse {
    const { parent, defaultSynth } = declaration;
    const binding = synthBinding(declaration, program);
    const diagnosticText =
      ownError ?? inheritedSynthError(this._host, declaration, program);
    const synth =
      !diagnosticText && binding ? resolve(program, binding) : undefined;
    const invalid = synth ? invalidSynth(this._host, synth) : "The synth definition is incomplete.";
    const diagnostic = diagnosticText ?? (invalid && (this.invalidBlockError(declaration, document, program) ?? invalid));
    const hint = this.synthHintFor(declaration, diagnostic, synth);
    const define = defineNodeAt(tree, document, declaration.range.start.line);
    const inheritedBinding =
      defaultSynth || diagnostic
        ? undefined
        : synthParentBinding(parent, program);
    const defaults = this._host.defaults();
    const inherited = defaultSynth
      ? defaults
      : inheritedBinding
        ? resolve(program, inheritedBinding)
        : undefined;
    const cadence = diagnostic ? undefined : this.synthCadenceFor(program);
    return {
      target: {
        ...declaration,
        diagnostic,
        hint,
        projectRevision: program.changes?.id,
        scripts: program.scripts,
        synth: diagnostic ? undefined : synth,
        ...(cadence ? { cadence } : {}),
        ...(define ? { fields: definitionFieldSources(document, define, this._host.documents.luauCacheFor(document.uri)) } : {}),
        ...(inherited && !diagnostic ? { inherited } : {}),
        ...(defaults && !diagnostic ? { defaults } : {}),
      },
    };
  }

  private resolveSynthTarget(
    { uri, line, sourceVersion }: InspectSynthParams,
    programs: Iterable<SparkProgram>,
    resolve: (
      program: SparkProgram,
      binding: string,
    ) => Record<string, unknown> | undefined,
  ): InspectSynthResponse {
    const documents = this._host.documents;
    const document = documents.get(uri);
    if (sourceVersion != null && document?.version !== sourceVersion) {
      return { target: null, rejected: true };
    }
    const tree = document ? documents.tree(uri) : undefined;
    const selection = document && tree ? defineDeclarationAt(document, tree, line) : null;
    if (!document || !tree || !selection) return { target: null };
    if (
      selection.kind &&
      selection.kind !== SYNTH_TYPE &&
      this._inspections.has(selection.kind)
    ) {
      return { target: null };
    }
    const owners = Array.from(programs).filter((candidate) =>
      Object.hasOwn(candidate.scripts, uri),
    );
    const current = this.currentPrograms(uri, owners);
    const defines = (candidate: SparkProgram) =>
      declarationKind(selection, candidate) !== "missing";
    const program = current.find(defines) ?? current[0];
    const resolving = owners.find(defines);
    const compileUri = (resolving ?? owners[0])?.uri ?? uri;
    const declaration = asSynthDeclaration(selection, program);
    if (!declaration) {
      return this.missingSynthDeclarationResponse(selection, document, program, resolving, compileUri);
    }
    const ownError = defineError(this._host, declaration, document, program)?.message;
    if (!program) {
      return { target: { ...declaration, diagnostic: ownError }, compileUri };
    }
    return this.buildResolvedSynthResponse(declaration, document, tree, program, ownError, resolve);
  }

  private synthsByBlock(
    program: SparkProgram,
    name: string,
    binding: string,
    parentBinding: string | undefined,
    { resolve, written }: SynthValues,
  ): SynthsByBlock | undefined {
    const amendments = (program.synthAmendments ?? []).filter((amendment) => amendment.name === name);
    const isDefault = name === KIND_DEFAULTS;
    const inherited = isDefault ? this._host.defaults() : parentBinding && resolve(parentBinding);
    if (!inherited || amendments.length === 0) return undefined;
    const ran = amendments.flatMap(({ site, replaces }): WrittenAmendment[] => {
      const fields = written(site);
      return fields ? [{ site, replaces, fields }] : [];
    });
    return synthsByBlock(resolve(binding), inherited, ran);
  }

  private synthProblem(
    program: SparkProgram,
    site: DefineSite,
    declaration: SynthDeclaration,
    values: SynthValues,
    amended: Map<string, SynthsByBlock | undefined>,
  ): string | undefined {
    const { resolve } = values;
    const binding = synthBinding(declaration, program);
    if (!binding) return undefined;
    const name = declaration.defaultSynth ? KIND_DEFAULTS : declaration.name;
    const parentBinding = synthParentBinding(program.defineBindings?.get(binding)?.parent, program);
    if (!amended.has(name)) amended.set(name, this.synthsByBlock(program, name, binding, parentBinding, values));
    const blocks = amended.get(name);
    const unamended = blocks ? blocks.defined : resolve(binding);
    const synth = declaration.amends ? blocks?.amended.get(site) : unamended;
    const message = synth ? invalidSynth(this._host, synth) : undefined;
    if (!message || declaration.defaultSynth || !parentBinding) return message;
    const parentSynth = resolve(parentBinding);
    return parentSynth && invalidSynth(this._host, parentSynth) === message ? undefined : message;
  }

  private synthSites(program: SparkProgram): (DefineSite | undefined)[] {
    const bindings = [...(program.defineBindings?.values() ?? [])];
    return [
      program.authoredDefaultSynth,
      ...(program.synthAmendments ?? []).map(({ site }) => site),
      ...bindings.filter(({ kind }) => kind === SYNTH_TYPE).map(({ site }) => site),
    ];
  }

  private invalidBlockError(declaration: SynthDeclaration, document: SparkdownDocument, program: SparkProgram): string | undefined {
    const checked: SparkProgram = { ...program, diagnostics: {} };
    this.collectSynthFieldDiagnostics(checked);
    if (defineError(this._host, declaration, document, checked)) return undefined;
    return otherBlockError(this._host, declaration, checked) ?? inheritedSynthError(this._host, declaration, checked);
  }

  collectSynthFieldDiagnostics(program: SparkProgram): void {
    const { preludeUri } = this._host;
    const sites = this.synthSites(program).filter((site): site is DefineSite => Boolean(site && site.uri !== preludeUri));
    if (sites.length === 0) return;
    const values = this._synthValues(program);
    if (!values) return;
    const amended = new Map<string, SynthsByBlock | undefined>();
    for (const site of sites) {
      const document = this._host.documents.get(site.uri);
      const tree = this._host.documents.tree(site.uri);
      const declaration =
        document && tree
          ? asSynthDeclaration(defineDeclarationAt(document, tree, site.line), program)
          : null;
      if (!declaration || !document || !tree || declaration.range.start.line !== site.line) {
        continue;
      }
      if (defineError(this._host, declaration, document, program)) continue;
      const message = this.synthProblem(program, site, declaration, values, amended);
      if (!message) continue;
      const header = defineNodeAt(tree, document, declaration.range.start.line)?.getChild("LuauDefine_begin");
      ((program.diagnostics ??= {})[document.uri] ??= []).push({
        range: header ? document.range(header.from, header.to) : declaration.range,
        severity: DiagnosticSeverity.Error,
        message,
        source: LANGUAGE_NAME,
      });
    }
  }

  editDefinition({
    type,
    uri,
    version,
    line,
    name,
    operations,
  }: EditDefinitionParams): DefinitionEditResult {
    const inspection = this.inspectionFor(type);
    if (!inspection) {
      return { refused: "This definition cannot be edited from the preview." };
    }
    const documents = this._host.documents;
    const document = documents.get(uri);
    const tree = documents.tree(uri);
    if (!document || !tree || document.version !== version) {
      return { refused: "The script changed before the edit could be applied." };
    }
    const selection = defineDeclarationAt(document, tree, line);
    const define = defineNodeAt(tree, document, line);
    if (
      !selection ||
      selection.name !== name ||
      selection.range.start.line !== line ||
      !define
    ) {
      return {
        refused: `The ${inspection.noun} ${name} is no longer on line ${line + 1}.`,
      };
    }
    return planDefinitionEdits(document, define, operations, inspection.noun);
  }
}
