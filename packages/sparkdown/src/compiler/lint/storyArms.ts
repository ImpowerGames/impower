import type { SyntaxNode, Tree } from "@lezer/common";
import { STATEMENT_SEPARATOR } from "../syntax/ruleNames";
import { Location } from "../typecheck/luau/Location";
import { LUAU_STATEMENTS, OPTION_HOLDERS } from "../typecheck/bridge/LuauUnitNodes";
import { ArmBlock, readLuauStoryStatements, type LuauDocumentCache, type LuauSyntaxError } from "../typecheck/bridge/readLuauAst";
import { readSparkdownStatements } from "../typecheck/bridge/SparkdownReading";

export interface StoryArm {
  block: ArmBlock;
  errors: readonly LuauSyntaxError[];
}

interface StoryArmNodes {
  separator: SyntaxNode;
  to: number;
  statements: SyntaxNode[];
}

function armHolders(tree: Tree): SyntaxNode[] {
  const holders: SyntaxNode[] = [];
  tree.iterate({
    enter: (node) => {
      if (OPTION_HOLDERS.has(node.name)) holders.push(node.node);
    },
  });
  return holders;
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

export function readStoryArms(tree: Tree, text: string, cache: LuauDocumentCache): StoryArm[] {
  const index = cache.lineIndex(text);
  return armHolders(tree)
    .flatMap(armsIn)
    .filter(({ statements }) => statements.length > 0)
    .map(({ separator, to, statements }) => {
      const { root, errors } = readLuauStoryStatements(statements, tree, text, cache, { arms: "besideInFunctions", isArm: true });
      readSparkdownStatements(root);
      const location = new Location(index.position(separator.to), index.position(to));
      return { block: new ArmBlock(location, root.body, index.position(text.indexOf("|", separator.from))), errors };
    });
}
