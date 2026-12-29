import { createNodeAnalysisBackend } from "@impower/sparkdown/src/analysis-backend/node-loader";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry, type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { ProgramTypeChecks } from "@impower/sparkdown/src/typecheck/ProgramTypeChecks";
import type { CompletionsAtResult } from "@impower/sparkdown/src/typecheck/typeQueries";
import type { Tree } from "@lezer/common";
import { afterAll, vi } from "vitest";
import { InsertTextFormat, type CompletionItem, type MarkupContent, type TextEdit } from "vscode-languageserver";
import { getCompletions } from "../../src/utils/providers/getCompletions";
import { getHover } from "../../src/utils/providers/getHover";
import { hoverWithType } from "../../src/utils/providers/typeHover";
import { completionsWithTypes, typedCompletionSiteAt } from "../../src/utils/providers/typedCompletions";

export const SCRIPT = "file:///proj/main.sd";
export const LUAU_FILE = "file:///proj/main.luau";

const HANG = 60_000;
const MARKER = /@([0-9A-Z])/g;

vi.setConfig({ testTimeout: HANG });

let checks: ProgramTypeChecks | undefined;

afterAll(async () => {
  await checks?.dispose();
  checks = undefined;
});

const RANKS = { "0": "matches", "1": "returnsMatch", "2": "ordinary", "3": "deprecated", "4": "wrongOperator" } as const;

export type ShownRank = (typeof RANKS)[keyof typeof RANKS];

export interface TypedList {
  items: CompletionItem[];
  labels: string[];
  untyped: string[];
  getUntyped(label: string): CompletionItem["textEdit"];
  asked: boolean;
  answer: CompletionsAtResult;
  context: string | undefined;
  item(label: string): CompletionItem | undefined;
  ranks(...labels: string[]): Record<string, ShownRank | undefined>;
  accept(label: string): string;
  acceptNewFunction(): string;
}

export interface ShownHover {
  value: string;
  marked: string;
}

export interface TypedDocument {
  text: string;
  document: SparkdownDocument;
  tree: Tree;
  offsetOf(marker: string): number;
  hover(marker: string): Promise<ShownHover | null>;
  at(marker: string, trigger?: string): Promise<TypedList>;
}

const insertedText = ({ insertTextFormat }: CompletionItem, text: string) =>
  insertTextFormat === InsertTextFormat.Snippet
    ? text.replace(/(?<!\\)\$0/, "¦").replace(/\\([\\$}])/g, "$1")
    : `${text}¦`;

const bySortText = (a: CompletionItem, b: CompletionItem) =>
  a.sortText! < b.sortText! ? -1 : a.sortText! > b.sortText! ? 1 : 0;

export async function typedDocument(marked: string, uri = SCRIPT, others: Record<string, string> = {}): Promise<TypedDocument> {
  const markers = new Map<string, number>();
  let text = "";
  let last = 0;
  for (const match of marked.matchAll(MARKER)) {
    text += marked.slice(last, match.index);
    markers.set(match[1]!, text.length);
    last = match.index + match[0].length;
  }
  text += marked.slice(last);
  const files = Object.entries({ [uri]: text, ...others }).map(([file, text]) => {
    const [, name, ext] = /([^/]+)\.(\w+)$/.exec(file)!;
    return { uri: file, type: "script", name, ext, text, version: 1, languageId: ext === "luau" ? "sparkdown-luau" : "sparkdown" };
  });
  const compiler = new SparkdownCompiler();
  compiler.configure({ files } as never);
  const main = SCRIPT in others ? SCRIPT : uri;
  const { program } = compiler.compile({ textDocument: { uri: main } } as never);
  checks ??= new ProgramTypeChecks(createNodeAnalysisBackend(), {
    checkDeadlineMs: HANG,
    queryWaitMs: HANG,
    completionWaitMs: HANG,
  });
  const checked = await checks.check(compiler.validation.typeCheckRequest(program)!);
  if (checked.status !== "checked") throw new Error(JSON.stringify(checked));
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  for (const { uri, text, languageId } of files) documents.set({ textDocument: { uri, text, version: 1, languageId } });
  const document = documents.get(uri)!;
  const tree = documents.tree(uri)!;
  const scripts = new Map(
    files.map(({ uri }) => {
      const read = (from: number, to: number) => documents.get(uri)!.read(from, to);
      return [uri, { annotations: documents.annotations(uri), tree: documents.tree(uri)!, read }];
    }),
  );

  const offsetOf = (marker: string): number => {
    const offset = markers.get(marker);
    if (offset === undefined) throw new Error(`no cursor marker @${marker} in the source`);
    return offset;
  };

  const hover = async (marker: string): Promise<ShownHover | null> => {
    const position = document.positionAt(offsetOf(marker));
    const others = getHover(document, tree, documents.annotations(uri), program, undefined, position);
    const found = await hoverWithType(others, document, tree, position, (maxLength) =>
      checks!.typeAt({ program: main, textDocument: { uri, version: 1 }, position, maxLength }),
    );
    return found && { value: (found.contents as MarkupContent).value, marked: found.range ? document.getText(found.range) : "" };
  };

  const at = async (marker: string, trigger?: string): Promise<TypedList> => {
    const offset = offsetOf(marker);
    const position = document.positionAt(offset);
    const context = trigger === undefined ? undefined : { triggerKind: 2 as const, triggerCharacter: trigger };
    const untyped = getCompletions(document, tree, scripts, program, undefined, position, context);
    const site = typedCompletionSiteAt(document, tree, offset, context);
    const answers: CompletionsAtResult[] = [];
    const result = await completionsWithTypes(untyped, site, async () => {
      const answered = await checks!.completionsAt({ program: main, textDocument: { uri, version: 1 }, position });
      answers.push(answered);
      return answered;
    }, () => program.typeNames ?? []);
    const answer: CompletionsAtResult = answers[0] ?? { status: "none" };
    const items = [...(Array.isArray(result) ? result : (result?.items ?? []))].sort(bySortText);
    const item = (label: string) => items.find((found) => found.label === label);
    const accept = (label: string) => {
      const found = item(label);
      if (!found) throw new Error(`${label} is not offered`);
      const typed = /[\p{L}\p{N}_]*$/u.exec(text.slice(0, offset))![0];
      const main = found.textEdit as TextEdit | undefined;
      const edits = [
        {
          from: main ? document.offsetAt(main.range.start) : offset - typed.length,
          to: main ? document.offsetAt(main.range.end) : offset,
          text: insertedText(found, main?.newText ?? found.insertText ?? found.label),
        },
        ...(found.additionalTextEdits ?? []).map(({ range, newText }) => ({
          from: document.offsetAt(range.start),
          to: document.offsetAt(range.end),
          text: newText,
        })),
      ].sort((a, b) => b.from - a.from);
      const accepted = edits.reduce((whole, edit) => whole.slice(0, edit.from) + edit.text + whole.slice(edit.to), text);
      return accepted.split("\n").find((line) => line.includes("¦"))!.trim();
    };
    return {
      items,
      labels: items.map(({ label }) => label),
      untyped: (untyped ?? []).map(({ label }) => label),
      getUntyped: (label) => untyped?.find((found) => found.label === label)?.textEdit,
      asked: site !== undefined,
      answer,
      context: answer.status === "ok" ? answer.context : undefined,
      item,
      ranks: (...labels) =>
        Object.fromEntries(labels.map((label) => [label, RANKS[item(label)?.sortText?.[0] as keyof typeof RANKS]])),
      accept,
      acceptNewFunction: () => {
        const generated = items.filter(({ labelDetails }) => labelDetails?.description === "new function");
        if (generated.length !== 1) throw new Error(`${generated.length} new functions are offered`);
        return accept(generated[0]!.label);
      },
    };
  };
  return { text, document, tree, offsetOf, hover, at };
}

const dedent = (text: string): string => {
  const lines = text.replace(/^\n|\n *$/g, "").split("\n");
  const indent = Math.min(...lines.filter((line) => line.trim()).map((line) => line.search(/\S/)));
  return lines.map((line) => line.slice(indent)).join("\n");
};

export const inFunction = (source: string) => typedDocument(`function main()\n${dedent(source)}\nend\n`);

export const inLuauFile = (source: string) => typedDocument(`${dedent(source)}\n`, LUAU_FILE);

export async function inBothPlaces(source: string, check: (at: TypedDocument["at"]) => Promise<void>): Promise<void> {
  for (const place of [inFunction, inLuauFile]) await check((await place(source)).at);
}
