import type { TextDocumentContentChangeEvent } from "vscode-languageserver-textdocument";
import type { EditDefinitionParams } from "../classes/messages/EditDefinitionMessage";
import type {
  InspectDefinitionParams,
  InspectDefinitionResponse,
} from "../classes/messages/InspectDefinitionMessage";
import type { SparkdownDocumentRegistry } from "../classes/SparkdownDocumentRegistry";
import type {
  DefinitionInspection,
  TypedDefinitionResolver,
} from "../types/DefinitionInspection";
import type { SparkProgram } from "../types/SparkProgram";
import {
  defineDeclarationAt,
  mapDeclarationStart,
} from "../utils/definitionDeclarationAt";
import {
  definitionFieldSources,
  defineNodeAt,
  planDefinitionEdits,
  type DefinitionEditResult,
} from "../utils/definitionFieldSources";
import { definitionInspection } from "../utils/definitionInspections";
import { getContextEntry } from "../utils/getContextEntry";
import {
  asSynthDeclaration,
  declarationKind,
  SYNTH_TYPE,
} from "../utils/synthDeclarationAt";
import {
  defineError,
  inheritedSynthError,
  invalidSynth,
  synthBinding,
  synthParentBinding,
  type InspectSynthParams,
  type InspectSynthResponse,
  type SynthHost,
} from "../utils/synthInspection";

export interface DefinitionInspectorHost extends SynthHost {
  readonly documents: SparkdownDocumentRegistry;
  filesEpoch(): number;
  dialogueDefaults(): Record<string, unknown> | undefined;
}

export class DefinitionInspectorService {
  protected readonly _host: DefinitionInspectorHost;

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

  constructor(host: DefinitionInspectorHost) {
    this._host = host;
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
      : definitionInspection(type);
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
    const documents = this._host.documents;
    const document = documents.get(uri);
    const tree = documents.tree(uri);
    const found =
      document && tree ? defineDeclarationAt(document, tree, line) : null;
    if (!found || found.kind != null || found.name === SYNTH_TYPE) {
      return response;
    }
    const declarationId = this.definitionDeclarationId(
      SYNTH_TYPE,
      uri,
      found.range.start,
      false,
    );
    if (declarationId == null) return response;
    return {
      target: {
        ...found,
        declarationId,
        diagnostic: "The synth definition is incomplete.",
        unresolved: true,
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
    if (!document) return { target: null };
    const tree = documents.tree(uri);
    if (!tree) return { target: null };
    const selection = defineDeclarationAt(document, tree, line);
    if (!selection) return { target: null };
    const owners = Array.from(programs).filter((candidate) =>
      Object.hasOwn(candidate.scripts, uri),
    );
    const current = this.currentPrograms(uri, owners);
    if (
      selection.kind &&
      selection.kind !== SYNTH_TYPE &&
      definitionInspection(selection.kind)
    ) {
      return { target: null };
    }
    const defines = (candidate: SparkProgram) =>
      declarationKind(selection, candidate) !== "missing";
    const program = current.find(defines) ?? current[0];
    const resolving = owners.find(defines);
    const compileUri = (resolving ?? owners[0])?.uri ?? uri;
    const declaration = asSynthDeclaration(selection, program);
    if (!declaration) {
      const missing = !program || !defines(program);
      if (
        selection.kind &&
        missing &&
        (!program || (resolving && resolving !== program))
      ) {
        return { target: null, compileUri };
      }
      if (selection.kind && missing && program) {
        const diagnostic =
          defineError(this._host, selection, document, program)?.message ??
          `The parent "${selection.parent}" does not resolve to a synth.`;
        return { target: { ...selection, diagnostic, unresolved: true } };
      }
      return { target: null };
    }
    const ownError = defineError(
      this._host,
      declaration,
      document,
      program,
    )?.message;
    if (!program) {
      return { target: { ...declaration, diagnostic: ownError }, compileUri };
    }
    const { parent, defaultSynth } = declaration;
    const binding = synthBinding(declaration, program);
    const projectRevision = program.changes?.id;
    const diagnosticText =
      ownError ?? inheritedSynthError(this._host, declaration, program);
    const synth =
      !diagnosticText && binding ? resolve(program, binding) : undefined;
    const diagnostic =
      diagnosticText ??
      (synth
        ? invalidSynth(this._host, synth)
        : "The synth definition is incomplete.");
    const frequency = synth?.["frequency"];
    const hint =
      !diagnostic &&
      declaration.property === "frequency" &&
      typeof frequency === "number" &&
      Number.isFinite(frequency)
        ? `Set pitch = { frequency = ${frequency} } to change the base pitch.`
        : undefined;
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
    const dialogue =
      getContextEntry(program.context, "typewriter", "dialogue") ??
      this._host.dialogueDefaults();
    const cadence =
      typeof dialogue?.letter_pause === "number" &&
      typeof dialogue?.min_syllable_length === "number"
        ? {
            letter_pause: dialogue.letter_pause,
            min_syllable_length: dialogue.min_syllable_length,
          }
        : undefined;
    return {
      target: {
        ...declaration,
        diagnostic,
        hint,
        projectRevision,
        scripts: program.scripts,
        synth: diagnostic ? undefined : synth,
        ...(cadence && !diagnostic ? { cadence } : {}),
        ...(define ? { fields: definitionFieldSources(document, define) } : {}),
        ...(inherited && !diagnostic ? { inherited } : {}),
        ...(defaults && !diagnostic ? { defaults } : {}),
      },
    };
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
