import type { SparkdownDocumentRegistry } from "../../documents/SparkdownDocumentRegistry";
import { collectMorphIssues, type LocatedMorphIssue, type MorphCheckMemo, type MorphScript, type WithdrawnDiagnostic } from "../../morph/collectMorphDiagnostics";
import type { MorphProgramChannel } from "../../../morph/types";
import type { Range } from "../../types/diagnosticTypes";
import type { SparkProgram } from "../../types/programTypes";
import {
  contextReadsFingerprint,
  holdsVariableReads,
  recordContextReads,
  recordVariableReads,
  type ContextReads,
  type VariableLiteral,
  type VariableLiterals,
} from "../../syntax/contextEntries";
import { LANGUAGE_NAME } from "../../types/documentTypes";
import { evaluatedIn, type PassWorkCounter } from "../../diagnostics/passWork";
import { profile } from "../../diagnostics/profile";
import { publishedDataField, publishedPlaces, severityOfLevel, wordingOfReport } from "../../diagnostics/wordedDiagnostics";

export interface MorphSources {
  scripts: (MorphScript & { uri: string })[];
  signature: string;
  starts: ReadonlyMap<string, readonly number[]>;
}

export interface MorphIssuesHost {
  documents: Pick<SparkdownDocumentRegistry, "get">;
  passWork(): PassWorkCounter;
  sources(program: SparkProgram): MorphSources;
  builtins(): Record<string, Record<string, any>> | undefined;
  inherit(base: any, override: any): any;
  variableLiterals(): VariableLiterals;
  previewing(): boolean;
  collected(): void;
  profilerId(): string | undefined;
}

interface Checked {
  scripts: string;
  starts: ReadonlyMap<string, readonly number[]>;
  channel: MorphProgramChannel | undefined;
  contextReads: ContextReads;
  contextFingerprint: string;
  declaredReads: ContextReads;
  declaredFingerprint: string;
  variableReads: ReadonlyMap<string, VariableLiteral | null | undefined>;
  withdrawn: WithdrawnDiagnostic[];
  issuesByUri: Map<string, LocatedMorphIssue[]>;
}

const sameRange = (a: Range, b: Range): boolean =>
  a.start.line === b.start.line && a.start.character === b.start.character && a.end.line === b.end.line && a.end.character === b.end.character;

export const MORPH_ISSUES = "validateMorphs";

export function morphIssuePass(host: MorphIssuesHost): (program: SparkProgram) => void {
  let checked: Checked | undefined;
  let memo: MorphCheckMemo | undefined;
  const run = (program: SparkProgram) => {
    if (!program.context) return;
    const uri = program.uri;
    profile("start", host.profilerId(), MORPH_ISSUES, uri);
    const sources = host.sources(program);
    const declared: Record<string, Record<string, any>> = {};
    for (const source of [host.builtins(), program.chunks?.tables?.structDefinitions]) {
      for (const [type, table] of Object.entries(source ?? {})) declared[type] = { ...declared[type], ...table };
    }
    const morphWork = host.passWork().pass(MORPH_ISSUES, "statements");
    let withdrawn: WithdrawnDiagnostic[];
    let issuesByUri: Map<string, LocatedMorphIssue[]>;
    let checkedStarts: ReadonlyMap<string, readonly number[]> = sources.starts;
    if (
      checked &&
      checked.scripts === sources.signature &&
      checked.channel === program.morphs &&
      checked.contextFingerprint === contextReadsFingerprint(program.context, checked.contextReads) &&
      checked.declaredFingerprint === contextReadsFingerprint(declared, checked.declaredReads) &&
      holdsVariableReads(host.variableLiterals(), checked.variableReads)
    ) {
      withdrawn = checked.withdrawn;
      issuesByUri = checked.issuesByUri;
      checkedStarts = checked.starts;
      for (const starts of sources.starts.values()) morphWork.reused += starts.length;
    } else {
      const context = recordContextReads(program.context);
      const definitions = recordContextReads(declared);
      const variables = recordVariableReads(host.variableLiterals());
      withdrawn = [];
      const next: MorphCheckMemo = new Map();
      issuesByUri = collectMorphIssues(sources.scripts, context.view, host.inherit, definitions.view, program.morphs, {
        withdrawn,
        lookup: variables.lookup,
        memo: { previous: memo, next },
        checked: (scriptUri, evaluated) => {
          if (evaluated) evaluatedIn(morphWork, scriptUri, 1);
          else morphWork.reused += 1;
        },
      });
      host.collected();
      if (!host.previewing()) {
        memo = next;
        checked = {
          scripts: sources.signature,
          starts: sources.starts,
          channel: program.morphs,
          contextReads: context.reads,
          contextFingerprint: contextReadsFingerprint(program.context, context.reads),
          declaredReads: definitions.reads,
          declaredFingerprint: contextReadsFingerprint(declared, definitions.reads),
          variableReads: variables.reads,
          withdrawn,
          issuesByUri,
        };
      }
    }
    const shiftSinceCheck = (scriptUri: string, offset: number) => {
      const starts = checkedStarts.get(scriptUri)!;
      const index = starts.findLastIndex((start) => start <= offset);
      return sources.starts.get(scriptUri)![index]! - starts[index]!;
    };
    for (const { uri: scriptUri, from, to, code } of withdrawn) {
      const list = program.diagnostics?.[scriptUri];
      const doc = host.documents.get(scriptUri);
      if (!list || !doc) continue;
      const shift = shiftSinceCheck(scriptUri, from);
      const range = doc.range(from + shift, to + shift);
      program.diagnostics![scriptUri] = list.filter((d) => !(d.code === code && sameRange(d.range, range)));
    }
    for (const [scriptUri, issues] of issuesByUri) {
      const doc = host.documents.get(scriptUri)!;
      for (const issue of issues) {
        const shift = shiftSinceCheck(scriptUri, issue.from);
        const range = doc.range(issue.from + shift, issue.to + shift);
        ((program.diagnostics ??= {})[scriptUri] ??= []).push({
          range,
          ...(issue.report
            ? wordingOfReport(issue.report)
            : { code: "morph", severity: severityOfLevel(issue.severity), message: { kind: "markdown", value: issue.message } }),
          ...publishedDataField(undefined, issue.report),
          relatedInformation: issue.related
            ? publishedPlaces(
                [{ location: { uri: issue.related.uri, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } }, message: issue.related.message }],
                { uri: scriptUri, range },
                issue.report,
              )
            : undefined,
          source: LANGUAGE_NAME,
        });
      }
    }
    profile("end", host.profilerId(), MORPH_ISSUES, uri);
  };
  return run;
}
