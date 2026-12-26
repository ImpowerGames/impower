import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { SyntaxNode, Tree } from "@lezer/common";
import { opensAlternator } from "../../src/compiler/syntax/alternators";
import { isDefineMethodCall } from "../../src/compiler/syntax/defineSyntax";
import { COMMENT, NEUTRAL } from "../../src/compiler/syntax/ruleNames";
import { SPARKDOWN_EXPRESSIONS, SPARKDOWN_ONLY } from "../../src/compiler/typecheck/bridge/LuauUnitNodes";
import { luauKind } from "./luauStatementExtents";
import { topLevelNodes } from "../../src/compiler/syntax/cstTraversal";

const TEST_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export interface SdFixture {
  name: string;
  text: string;
}

export function sdFixtures(root = TEST_ROOT): SdFixture[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sd"))
    .map((entry) => join(entry.parentPath, entry.name))
    .map((file) => ({ name: relative(root, file).replaceAll("\\", "/"), text: readFileSync(file, "utf8").replace(/\r\n?/g, "\n") }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

export interface FixtureUnit {
  from: number;
  to: number;
  luau: string;
  luauPrefix: number;
  isBlanked: (offset: number) => boolean;
  isSparkdown: (offset: number) => boolean;
}

interface Span {
  from: number;
  to: number;
}

const FUNCTION = /^(FunctionDefinition|MethodDefinition)$/;
const HANDLER = "SparkleHandlerClosure";
const METHOD_PREFIX = "function ";
const PART_OF_PREVIOUS = /^(LineContinuation|UntilCondition)$/;
const STRING_OR_COMMENT = /^(?!.*TargetTypeCastAfterComment$).*(String|Comment)$/;
const INTERPOLATED = /InterpolatedString(_content)?$/;
const SPARKDOWN_MARKS = new Set(["LuauBacktickFunctionCallShorthand", "LuauNewKeyword", "LuauExplicitStatementMark"]);
const AT_IN_NAME = /(?<=\w)@(?=\w)/g;

function isStory(node: SyntaxNode): boolean {
  return SPARKDOWN_ONLY.has(node.name) || (!node.type.isError && !node.name.startsWith("Luau") && !NEUTRAL.test(node.name));
}

function trimmed(text: string, { from, to }: Span): Span {
  while (from < to && /\s/.test(text[from]!)) from++;
  while (to > from && /\s/.test(text[to - 1]!)) to--;
  return { from, to };
}

class Projection {
  readonly chars: string[];
  readonly sparkdown: Span[] = [];

  constructor(private readonly text: string) {
    this.chars = text.split("");
  }

  read(parent: SyntaxNode): void {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (SPARKDOWN_EXPRESSIONS.has(child.name) && opensAlternator(child)) this.placeValue(child);
      else if (SPARKDOWN_MARKS.has(child.name)) this.remove(child);
      else if (child.name === "LuauScopeModifier") this.declareLocal(child);
      else if (STRING_OR_COMMENT.test(child.name) && !INTERPOLATED.test(child.name)) continue;
      else if (isStory(child) && !INTERPOLATED.test(parent.name)) this.remove(child);
      else {
        if (!child.firstChild) this.joinName(child);
        this.read(child);
      }
    }
  }

  private write(at: number, written: string): void {
    for (let i = 0; i < written.length; i++) this.chars[at + i] = written[i]!;
  }

  private remove({ from, to }: Span): void {
    this.sparkdown.push({ from, to });
    for (let i = from; i < to; i++) if (this.chars[i] !== "\n") this.chars[i] = " ";
  }

  private placeValue(value: SyntaxNode): void {
    this.remove(value);
    const { from, to } = trimmed(this.text, value);
    const firstLine = this.text.slice(from, to).indexOf("\n");
    if (firstLine > 0) {
      this.write(from, `${"_".repeat(firstLine - 1)}(`);
      this.write(to - 1, ")");
    } else if (to - from > 2) this.write(from, `${"_".repeat(to - from - 2)}()`);
    else this.write(from, "_".repeat(to - from));
  }

  private declareLocal(modifier: SyntaxNode): void {
    const { from, to } = trimmed(this.text, modifier);
    if (this.text.slice(from, to) === "store") this.write(from, "local");
  }

  private joinName(leaf: SyntaxNode): void {
    for (const { index } of this.text.slice(leaf.from, leaf.to).matchAll(AT_IN_NAME)) this.chars[leaf.from + index] = "_";
  }
}

export function fixtureUnits(tree: Tree, text: string): FixtureUnit[] {
  const units: (Span & { nodes: SyntaxNode[] })[] = [];
  const add = (node: SyntaxNode, whole: boolean) => {
    let { from, to } = trimmed(text, node);
    if (from === to) return;
    if (whole) {
      from = text.lastIndexOf("\n", from - 1) + 1;
      const end = text.indexOf("\n", to);
      to = end < 0 ? text.length : end;
    }
    const last = units.at(-1);
    if (last && (from < last.to || PART_OF_PREVIOUS.test(luauKind(node.name)) || luauKind(last.nodes.at(-1)!.name) === "FunctionAttributes")) {
      last.to = Math.max(last.to, to);
      last.nodes.push(node);
    } else units.push({ from, to, nodes: [node] });
  };
  const lineOf = (offset: number) => text.slice(0, offset).split("\n").length;
  const addFunctions = (node: SyntaxNode) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      const kind = luauKind(child.name);
      if (isDefineMethodCall(child, lineOf)) continue;
      const body = kind === HANDLER ? child.getChild(`${child.name}_content`) : FUNCTION.test(kind) ? child : null;
      if (body) add(body, false);
      else addFunctions(child);
    }
  };
  for (const node of topLevelNodes(tree)) {
    if (COMMENT.test(node.name) || node.name === "LuauEndKeyword" || NEUTRAL.test(node.name)) continue;
    if (isStory(node)) addFunctions(node);
    else add(node, true);
  }
  return units.map(({ from, to, nodes }) => {
    const projection = new Projection(text);
    for (const node of nodes) projection.read(node);
    const prefix = luauKind(nodes[0]!.name) === "MethodDefinition" ? METHOD_PREFIX : "";
    return {
      from,
      to,
      luau: prefix + projection.chars.slice(from, to).join(""),
      luauPrefix: prefix.length,
      isBlanked: (at) => /\s/.test(projection.chars[at]!),
      isSparkdown: (at) => projection.sparkdown.some((span) => at >= span.from && at < span.to),
    };
  });
}
