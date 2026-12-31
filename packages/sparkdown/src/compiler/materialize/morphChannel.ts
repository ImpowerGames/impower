import type { Tree } from "@lezer/common";
import { KIND_DEFAULTS } from "../syntax/amendSyntax";
import {
  keepCompiledAndLatest,
  materializeMorphChannel,
  prepareMorphChannelBase,
  rebaseMorphChannel,
  type MorphChannelBase,
} from "../../morph/channel";
import { inheritDefaults } from "../syntax/inheritDefaults";
import {
  topLevelNodeCount,
  type PassWorkCounter,
} from "../diagnostics/passWork";
import { profile } from "../diagnostics/profile";
import { publishedReport } from "../diagnostics/wordedDiagnostics";
import type { SparkdownDocumentRegistry } from "../documents/SparkdownDocumentRegistry";
import {
  isMorphNode,
  MORPH_WORDS,
  readWrittenMorphs,
  type MorphScript,
} from "../morph/collectMorphDiagnostics";
import { definedMorphs } from "../morph/morphAmendments";
import {
  contextReadsFingerprint,
  holdContextReads,
  holdsVariableReads,
  recordContextReads,
  recordVariableReads,
  type ContextReads,
  type VariableLiteral,
  type VariableLiterals,
} from "../syntax/contextEntries";
import { KeywordIndex } from "../syntax/findKeywordNodes";
import { LANGUAGE_NAME } from "../types/documentTypes";
import type { SparkProgram } from "../types/programTypes";
import type { RedefinedBlocks } from "../workspace/redefinedBlocks";
import type { ProjectReadView, WrittenMorphInput } from "../validators/contracts";
import { morphTables, type MorphTables } from "../validators/tables/morphs";

export interface MorphSourcesSnapshot {
  scripts: (MorphScript & { uri: string })[];
  signature: string;
  starts: Map<string, number[]>;
}

export interface MorphWorkStats {
  basesPrepared: number;
  looksEvaluated: number;
  issueCollections: number;
}

export class MorphChannelMaterializer {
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
  protected _keptWrittenMorphs?: {
    scripts: string;
    variableReads: ReadonlyMap<string, VariableLiteral | null | undefined>;
    morphs: ReadonlyMap<string, WrittenMorphInput>;
  };
  protected _keptEffectiveMorphs?: {
    entries: [string, Record<string, unknown>][];
    signature: string;
  };
  protected _keptPublishedMorphs?: {
    source: Record<string, unknown> | undefined;
    table: Record<string, unknown>;
    placed: ReadonlyMap<string, Record<string, unknown>>;
  };
  protected _workStats: MorphWorkStats = {
    basesPrepared: 0,
    looksEvaluated: 0,
    issueCollections: 0,
  };

  constructor() {
    this._morphTables = morphTables((base, override) =>
      inheritDefaults(base, override),
    );
  }

  get workStats(): MorphWorkStats {
    return this._workStats;
  }

  noteIssueCollection(): void {
    this._workStats.issueCollections += 1;
  }

  collectSources(
    documents: SparkdownDocumentRegistry,
    program: SparkProgram,
    redefined: RedefinedBlocks,
    passWork: PassWorkCounter,
  ): MorphSourcesSnapshot {
    const scripts: (MorphScript & { uri: string })[] = [];
    const parts: string[] = [];
    const starts = new Map<string, number[]>();
    const work = passWork.pass("morphSources", "top-level nodes");
    for (const scriptUri of Object.keys(program.scripts)) {
      const doc = documents.get(scriptUri);
      const tree = doc && documents.tree(scriptUri);
      if (!doc || !tree) continue;
      let found = this._morphNodes.get(tree);
      if (found) {
        work.reused += topLevelNodeCount(tree);
      } else {
        const read = (from: number, to: number) => doc.read(from, to);
        const nodes = this._morphKeywordNodes.get(
          passWork,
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
      const isRedefinition = (from: number) => redefined.has(scriptUri, from);
      scripts.push({
        uri: scriptUri,
        read: (from, to) => doc.read(from, to),
        position: (offset) => doc.positionAt(offset),
        tree,
        isRedefinition,
      });
      starts.set(scriptUri, found.starts);
      const dropped = found.starts.flatMap((from, index) => (isRedefinition(from) ? [index] : []));
      parts.push(`U${scriptUri}`, ...found.shapes, ...(dropped.length > 0 ? [`D${dropped.join(",")}`] : []));
    }
    return { scripts, signature: parts.join("\u0000"), starts };
  }

  readWrittenMorphs(
    sources: MorphSourcesSnapshot,
    commit: boolean,
    variableLiterals: VariableLiterals,
  ): ReadonlyMap<string, WrittenMorphInput> {
    const cached = this._keptWrittenMorphs;
    if (
      cached &&
      cached.scripts === sources.signature &&
      holdsVariableReads(variableLiterals, cached.variableReads)
    ) {
      return cached.morphs;
    }
    const variables = recordVariableReads(variableLiterals);
    const morphs = new Map<string, WrittenMorphInput>();
    const written = readWrittenMorphs(sources.scripts, variables.lookup);
    const defined = definedMorphs(written, inheritDefaults);
    for (const [name, { own, parent }] of defined.byName) {
      morphs.set(name, { own, parent });
    }
    if (defined.defaults) morphs.set(KIND_DEFAULTS, { own: defined.defaults, parent: "" });
    if (commit) {
      this._keptWrittenMorphs = {
        scripts: sources.signature,
        variableReads: variables.reads,
        morphs,
      };
    }
    return morphs;
  }

  protected resolveEffectiveMorphs(
    writtenMorphs: ReadonlyMap<string, WrittenMorphInput>,
    read: ProjectReadView,
    commit: boolean,
  ) {
    const morphs = new Map<string, Record<string, unknown>>();
    const placed = new Map<string, Record<string, unknown>>();
    for (const name of writtenMorphs.keys()) {
      if (name === KIND_DEFAULTS) continue;
      const fields = read.get(this._morphTables.effective, name);
      if (fields) morphs.set(name, fields);
      const entry = read.get(this._morphTables.placed, name);
      if (entry) placed.set(name, entry);
    }
    const entries = [...morphs];
    const kept = this._keptEffectiveMorphs;
    const same =
      kept &&
      kept.entries.length === entries.length &&
      kept.entries.every(
        ([name, fields], i) =>
          name === entries[i]![0] && fields === entries[i]![1],
      );
    const signature = same ? kept.signature : JSON.stringify(entries);
    if (commit) {
      this._keptEffectiveMorphs = { entries, signature };
    }
    return { morphs, placed, signature };
  }

  protected resolveChannelBase(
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
      this._workStats.basesPrepared += 1;
    }
    this._morphChannelBases = keepCompiledAndLatest(bases, found, !commit);
    return { base: found.base, prepared };
  }

  protected publishPlacedMorphs(
    context: NonNullable<SparkProgram["context"]>,
    placed: ReadonlyMap<string, Record<string, unknown>>,
    commit: boolean,
  ): void {
    if (placed.size === 0) {
      return;
    }
    const source = context["morph"];
    const kept = this._keptPublishedMorphs;
    if (
      kept &&
      kept.source === source &&
      kept.placed.size === placed.size &&
      [...placed].every(([name, entry]) => kept.placed.get(name) === entry)
    ) {
      context["morph"] = kept.table;
      return;
    }
    const morphs = { ...source };
    for (const [name, entry] of placed) morphs[name] = entry;
    context["morph"] = morphs;
    if (commit) {
      this._keptPublishedMorphs = { source, table: morphs, placed };
    }
  }

  populate(
    program: SparkProgram,
    read: ProjectReadView,
    writtenMorphs: ReadonlyMap<string, WrittenMorphInput>,
    commit: boolean,
    passWork: PassWorkCounter,
    profilerId: string | undefined,
  ): void {
    const context = program.context;
    if (!context) return;
    const uri = program.uri;
    profile("start", profilerId, "populateMorphChannel", uri);
    const {
      morphs: effective,
      placed,
      signature,
    } = this.resolveEffectiveMorphs(writtenMorphs, read, commit);
    this.publishPlacedMorphs(context, placed, commit);
    delete program.imageSizeRequests;
    const channelWork = passWork.pass("populateMorphChannel", "keys");
    const bindingWork = passWork.pass("morphBindings", "keys");
    const rowWork = passWork.pass("morphImpliedRows", "keys");
    if (effective.size === 0) {
      delete program.morphs;
    } else {
      const { base, prepared } = this.resolveChannelBase(
        context,
        effective,
        signature,
        commit,
      );
      channelWork[prepared ? "evaluated" : "reused"] += effective.size;
      const {
        channel,
        sizeReports,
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
      this._workStats.looksEvaluated += evaluatedLooks;
      program.morphs = channel;
      if (imageSizeRequests.length > 0) {
        program.imageSizeRequests = imageSizeRequests;
      }
      for (const { uri: file, report, severity, message } of sizeReports) {
        const range = {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 0 },
        };
        ((program.diagnostics ??= {})[file] ??= []).push({
          range,
          ...(report ? publishedReport(report, { uri: file, range }) : { severity, message }),
          source: LANGUAGE_NAME,
        });
      }
    }
    profile("end", profilerId, "populateMorphChannel", uri);
  }
}
