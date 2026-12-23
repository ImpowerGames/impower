import type { Tree } from "@lezer/common";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity, type SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { containmentFailures, errorFailures, type Failure } from "./luauBrokenUnitChecks";
import { TextLines } from "./luauBrokenUnitTokens";
import { STORY_AHEAD, type BrokenUnit } from "./luauBrokenUnits";
import { messageOf, NOT_SYNTAX } from "./luauSyntaxReadings";

const URI = "inmemory:///main.sd";

function quietly<T>(run: () => T): T {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return run();
  } finally {
    Object.assign(console, { warn, error, log });
  }
}

const scriptFile = (text: string) => ({ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" });

class DocumentCompiler {
  private readonly compiler = new SparkdownCompiler();
  private text = "";
  private version = 1;

  constructor() {
    this.compiler.configure({ files: [scriptFile("")] } as never);
  }

  parse(text: string): Tree {
    return this.compiler.documents.parser.parse(text);
  }

  get tree(): Tree {
    return this.compiler.documents.tree(URI)!;
  }

  private compile(): SparkDiagnostic[] {
    const { program } = quietly(() => this.compiler.compile({ textDocument: { uri: URI } } as never));
    return program.diagnostics?.[URI] ?? [];
  }

  open(text: string): SparkDiagnostic[] {
    this.compiler.removeFile({ file: { uri: URI } } as never);
    this.compiler.addFile({ file: scriptFile(text) } as never);
    this.text = text;
    this.version = 1;
    return this.compile();
  }

  edit(text: string): SparkDiagnostic[] {
    const before = this.text;
    const shorter = Math.min(before.length, text.length);
    let from = 0;
    while (from < shorter && before[from] === text[from]) from += 1;
    let kept = 0;
    while (kept < shorter - from && before.at(-1 - kept) === text.at(-1 - kept)) kept += 1;
    const lines = new TextLines(before);
    const range = { start: lines.position(from), end: lines.position(before.length - kept) };
    this.version += 1;
    this.compiler.updateDocument({
      textDocument: { uri: URI, version: this.version },
      contentChanges: [{ range, text: text.slice(from, text.length - kept) }],
    } as never);
    this.text = text;
    return this.compile();
  }
}

const isRule = (message: string) => NOT_SYNTAX.some((pattern) => pattern.test(message));

const placed = (d: SparkDiagnostic) => {
  const { start, end } = d.range;
  return `${start.line + 1}:${start.character + 1}-${end.line + 1}:${end.character + 1} ${messageOf(d).replace(/\*([a-z]+)-\d+\*/g, "*$1-#*")}`;
};

export class BrokenUnitRunner {
  private cold = new DocumentCompiler();
  private incremental = new DocumentCompiler();
  private readonly wholeTrees = new Map<string, Tree>();

  parse = (text: string) => this.cold.parse(text);

  check(broken: BrokenUnit): Failure[] {
    try {
      const cold = this.cold.open(broken.text);
      return [...this.errors(broken, cold), ...containmentFailures(broken, this.cold.tree, this.wholeTree(broken)), ...this.stability(broken, cold)];
    } catch (error) {
      this.cold = new DocumentCompiler();
      this.incremental = new DocumentCompiler();
      return [{ criterion: "1 compiles", detail: `the compile threw ${String(error)}` }];
    }
  }

  private wholeTree({ whole }: BrokenUnit): Tree {
    const kept = this.wholeTrees.get(whole.text);
    if (kept) return kept;
    const tree = this.parse(whole.text);
    this.wholeTrees.clear();
    this.wholeTrees.set(whole.text, tree);
    return tree;
  }

  private errors(broken: BrokenUnit, cold: readonly SparkDiagnostic[]): Failure[] {
    const lines = new TextLines(broken.text);
    const reported = cold.filter((d) => d.severity === DiagnosticSeverity.Error).map((d) => ({ offset: lines.offset(d.range.start), message: messageOf(d) }));
    return errorFailures(broken, reported, isRule);
  }

  private stability(broken: BrokenUnit, cold: readonly SparkDiagnostic[]): Failure[] {
    this.incremental.open(broken.whole.text.slice(STORY_AHEAD.length));
    this.incremental.edit(broken.whole.text);
    const edited = this.incremental.edit(broken.text).map(placed).sort();
    const fresh = cold.map(placed).sort();
    if (JSON.stringify(edited) === JSON.stringify(fresh)) return [];
    const only = (a: string[], b: string[]) => a.filter((d) => !b.includes(d)).join(" / ") || "nothing more";
    return [{ criterion: "5 stable", detail: `only the incremental compile reports ${only(edited, fresh)}; only the cold one reports ${only(fresh, edited)}` }];
  }
}
