import type { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { CompiledBlock } from "../../src/compiler/documents/annotators/CompilationAnnotator";
import type { StatementShape } from "../../src/compiler/lower/memo/statementShape";
import type { ParsedObject } from "../../src/inkjs/compiler/Parser/ParsedHierarchy/Object";
import { ConstantDeclaration } from "../../src/inkjs/compiler/Parser/ParsedHierarchy/Declaration/ConstantDeclaration";
import { VariableAssignment } from "../../src/inkjs/compiler/Parser/ParsedHierarchy/Variable/VariableAssignment";
import { compilerNamedTexts, resolutionsOf } from "../../src/program/ChunkStore";
import { readsKey } from "../../src/program/programFlows";
import { MAIN_URI, rootChunks } from "./programHarness";

export interface ProgramStatement {
  syntax: string;
  key: string;
  from: number;
  to: number;
  chunk: Int32Array;
  untouchable: boolean;
}

const initializers = (objects: readonly ParsedObject[]): ParsedObject[] => {
  const out: ParsedObject[] = [];
  const visit = (obj: ParsedObject) => {
    if (obj instanceof ConstantDeclaration) {
      out.push(obj.expression);
      return;
    }
    if (obj instanceof VariableAssignment && obj.isGlobalDeclaration) {
      if (obj.expression) out.push(obj.expression);
      return;
    }
    for (const child of obj.content ?? []) visit(child);
  };
  objects.forEach(visit);
  return out;
};

export interface TextEdit {
  offset: number;
  end: number;
  insert: string;
}

export function uniqueKeys(statements: readonly ProgramStatement[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { key } of statements) {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return new Map(
    statements.filter(({ key }) => counts.get(key) === 1).map(({ key, from }) => [key, from]),
  );
}

export function untouchedChunks(
  c: SparkdownCompiler,
  { offset, end, insert }: TextEdit,
  keysBefore: ReadonlyMap<string, number>,
): Int32Array[] {
  const insertEnd = offset + insert.length;
  const statements = programStatements(c);
  const unique = uniqueKeys(statements);
  return statements
    .filter(
      (s) =>
        (s.to < offset - 1 || s.from > insertEnd + 1) &&
        keysBefore.get(s.key) === (s.from > insertEnd ? s.from - insertEnd + end : s.from) &&
        unique.has(s.key) &&
        s.untouchable,
    )
    .map((s) => s.chunk);
}

export function programStatements(c: SparkdownCompiler): ProgramStatement[] {
  const store = c.chunkStore;
  const held = new Set(store?.current ? rootChunks(store.current) : []);
  const document = c.documents.get(MAIN_URI)!;
  const text = document.getText();
  const out: ProgramStatement[] = [];
  const visit = (
    shape: StatementShape,
    base: number,
    key: object,
    owners: string,
  ) => {
    const from = base + shape.from;
    const to = base + shape.to;
    const flowChunk = store?.chunkOf(key);
    const chunk = flowChunk ?? store?.declarationChunkOf(key);
    if (chunk && held.has(chunk)) {
      const syntax = `${shape.node} ${document.positionAt(from).character} ${text.slice(from, to)}`;
      const bodies = new Set(
        shape.bodies.flatMap((body) => body.statements.flatMap((s) => s.objects)),
      );
      out.push({
        syntax,
        key: [
          flowChunk ? "statement" : "declaration",
          owners,
          syntax,
          readsKey(shape.reads),
          ...resolutionsOf(
            flowChunk ? shape.objects : initializers(shape.objects),
            bodies,
          ),
          `defines:${store?.definesOf(chunk) ?? ""}`,
        ].join("\u0000"),
        from,
        to,
        chunk,
        untouchable:
          !shape.reads.other.some((read) => read.startsWith("routing:")) &&
          compilerNamedTexts(shape.objects).length === 0,
      });
    }
    for (const body of shape.bodies) {
      for (const nested of body.statements) {
        visit(nested, base, nested, `${owners}/${shape.node}`);
      }
    }
  };
  const cur = c.documents.annotations(MAIN_URI).compilations.iter();
  while (cur.value) {
    const block = cur.value.type as CompiledBlock;
    if (block.statement) {
      visit(
        {
          ...block.statement,
          to: Math.max(block.statement.to, cur.to - cur.from),
          objects: block.content?.[0]?.content ?? [],
        },
        cur.from,
        block,
        "",
      );
    }
    cur.next();
  }
  return out;
}
