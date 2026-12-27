import type { SyntaxNode, Tree } from "@lezer/common";
import { STATEMENT_SEPARATOR } from "../syntax/ruleNames";
import { isSparkdownNode, visitAst } from "../typecheck/luau/Ast";
import { Location, Position } from "../typecheck/luau/Location";
import type { KeptArm } from "../typecheck/bridge/luauDocumentCache";
import { LUAU_STATEMENTS } from "../typecheck/bridge/LuauUnitNodes";
import { ArmBlock, movedUnit, readLuauStoryStatements, type LuauDocumentCache, type StoryArm } from "../typecheck/bridge/readLuauAst";
import { readSparkdownStatements } from "../typecheck/bridge/SparkdownReading";

interface StoryArmNodes {
  separator: SyntaxNode;
  to: number;
  statements: SyntaxNode[];
}

function armsIn(holder: SyntaxNode): StoryArmNodes[] {
  const arms: StoryArmNodes[] = [];
  let previous: SyntaxNode | undefined;
  for (let child = holder.firstChild; child; child = child.nextSibling) {
    const arm = arms[arms.length - 1];
    if (child.name === "LuauAlternatorSeparator") arms.push({ separator: child, to: child.to, statements: [] });
    else if (arm) {
      arm.to = child.to;
      const last = arm.statements[arm.statements.length - 1];
      const separates = child.name === STATEMENT_SEPARATOR && !!last && last.from === previous?.from;
      if (LUAU_STATEMENTS.has(child.name) || separates) arm.statements.push(child);
    }
    previous = child;
  }
  return arms;
}

function readArm({ separator, to, statements: nodes }: StoryArmNodes, tree: Tree, text: string, cache: LuauDocumentCache): StoryArm {
  const index = cache.lineIndex(text);
  const first = index.lineAt(separator.from);
  const lines = Array.from({ length: index.lineAt(to) - first + 1 }, (_, line) => first + line);
  const at = (offset: number) => {
    const { line, column } = index.position(offset);
    return new Position(line - first, column);
  };
  const { root, errors, statements } = readLuauStoryStatements(nodes, tree, text, cache, { arms: "besideInFunctions", isArm: true, lines });
  readSparkdownStatements(root);
  return { block: new ArmBlock(new Location(at(separator.to), at(to)), root.body, at(text.indexOf("|", separator.from))), errors, statements, lines };
}

function isLuauAlone({ block, errors }: StoryArm): boolean {
  let alone = errors.length === 0;
  visitAst(block, {
    visit(node) {
      alone &&= !isSparkdownNode(node);
      return alone;
    },
  });
  return alone;
}

export function readStoryArms(holders: readonly SyntaxNode[], tree: Tree, text: string, cache: LuauDocumentCache): StoryArm[] {
  const index = cache.lineIndex(text);
  const kept = new Map<string, KeptArm>();
  const written = new Map<string, number>();
  const read = holders
    .flatMap(armsIn)
    .filter(({ statements }) => statements.length > 0)
    .map((nodes) => {
      const { separator, to, statements } = nodes;
      const { from } = separator;
      const line = index.lineAt(from);
      const lineStart = index.starts[line]!;
      const places = [separator, ...statements].map((node) => `${node.name}:${node.from - from}:${node.to - from}`);
      const content = `${from - lineStart} ${to - from} ${places.join(" ")}\n${text.slice(lineStart, index.lineEnd(index.lineAt(to)))}`;
      const nth = (written.get(content) ?? 0) + 1;
      written.set(content, nth);
      const key = `${nth} ${content}`;
      const before = cache.arms.get(key);
      const arm = before ? movedUnit(before.arm, line - before.line, from - before.from) : readArm(nodes, tree, text, cache);
      if (before || isLuauAlone(arm)) kept.set(key, { arm, line, from });
      return arm;
    });
  cache.arms = kept;
  return read;
}
