import {
  AstExpr,
  AstExprBinary,
  AstExprCall,
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprGlobal,
  AstExprGroup,
  AstExprIfElse,
  AstExprIndexExpr,
  AstExprIndexName,
  AstExprInterpString,
  AstExprLocal,
  AstExprSparkdownCallShorthand,
  AstExprSparkdownDivertTarget,
  AstExprSparkdownInterpString,
  AstExprSparkdownNew,
  AstExprSparkdownPicture,
  AstExprSparkdownRegex,
  AstExprSparkdownStoryText,
  AstExprTable,
  AstExprTypeAssertion,
  AstExprUnary,
  AstExprVarargs,
  AstStatFor,
  AstStatIf,
  AstTableAccess,
  AstTypeTable,
  BinaryOp,
  QuoteStyle,
  TableItemKind,
  UnaryOp,
  binaryOpToString,
  visitAst,
  type AstNode,
} from "../typecheck/luau/Ast";
import { decodeBytes } from "../typecheck/luau/Linter";
import type { Location } from "../typecheck/luau/Location";
import { integerLiteralOverflows, numberLiteralValue, stringLiteralValue } from "../syntax/literals";
import { lintFormatStringCall } from "./formatString";
import type { NumberedBlock } from "../syntax/numberedBlocks";
import { isTypeNode, type LuauLint, type LuauLintCode, type Offsets } from "./luauLintSupport";

function similarLeaf(a: AstExpr, b: AstExpr): boolean | undefined {
  if (a instanceof AstExprConstantNil || a instanceof AstExprVarargs) return true;
  if (a instanceof AstExprConstantBool && b instanceof AstExprConstantBool) return a.value === b.value;
  if (a instanceof AstExprConstantNumber && b instanceof AstExprConstantNumber) return a.value === b.value;
  if (a instanceof AstExprConstantString && b instanceof AstExprConstantString) return a.value === b.value;
  if (a instanceof AstExprLocal && b instanceof AstExprLocal) return a.local === b.local;
  if (a instanceof AstExprGlobal && b instanceof AstExprGlobal) return a.name === b.name;
  return undefined;
}

function similarSparkdown(a: AstExpr, b: AstExpr): boolean | undefined {
  if (a instanceof AstExprSparkdownInterpString && b instanceof AstExprSparkdownInterpString) {
    if (a.strings.length !== b.strings.length || a.expressions.length !== b.expressions.length) return false;
    return a.strings.every((s, i) => s === b.strings[i]) && a.expressions.every((e, i) => similar(e, b.expressions[i]!));
  }
  if (a instanceof AstExprSparkdownCallShorthand && b instanceof AstExprSparkdownCallShorthand) return similar(a.expr, b.expr);
  if (a instanceof AstExprSparkdownDivertTarget && b instanceof AstExprSparkdownDivertTarget) return a.path === b.path;
  if (a instanceof AstExprSparkdownRegex && b instanceof AstExprSparkdownRegex) return a.pattern === b.pattern && a.flags === b.flags;
  if (a instanceof AstExprSparkdownPicture && b instanceof AstExprSparkdownPicture) return a.look === b.look;
  if (a instanceof AstExprSparkdownStoryText && b instanceof AstExprSparkdownStoryText) return false;
  if (a instanceof AstExprSparkdownNew && b instanceof AstExprSparkdownNew) {
    if (a.className !== b.className || a.kindName !== b.kindName || a.hasArgs !== b.hasArgs || a.args.length !== b.args.length) return false;
    return a.args.every((arg, i) => similar(arg, b.args[i]!));
  }
  return undefined;
}

function similarTable(a: AstExprTable, b: AstExprTable): boolean {
  if (a.items.length !== b.items.length) return false;
  return a.items.every((item, i) => {
    const other = b.items[i]!;
    if (item.kind !== other.kind || !item.key !== !other.key) return false;
    if (item.key && other.key && !similar(item.key, other.key)) return false;
    return similar(item.value, other.value);
  });
}

function similarAccessOrCall(a: AstExpr, b: AstExpr): boolean | undefined {
  if (a instanceof AstExprGroup && b instanceof AstExprGroup) return similar(a.expr, b.expr);
  if (a instanceof AstExprCall && b instanceof AstExprCall) {
    return a.args.length === b.args.length && a.self === b.self && similar(a.func, b.func) && a.args.every((arg, i) => similar(arg, b.args[i]!));
  }
  if (a instanceof AstExprIndexName && b instanceof AstExprIndexName) return a.index === b.index && similar(a.expr, b.expr);
  if (a instanceof AstExprIndexExpr && b instanceof AstExprIndexExpr) return similar(a.expr, b.expr) && similar(a.index, b.index);
  if (a instanceof AstExprTable && b instanceof AstExprTable) return similarTable(a, b);
  return undefined;
}

function similarCompound(a: AstExpr, b: AstExpr): boolean {
  const accessOrCall = similarAccessOrCall(a, b);
  if (accessOrCall !== undefined) return accessOrCall;
  if (a instanceof AstExprUnary && b instanceof AstExprUnary) return a.op === b.op && similar(a.expr, b.expr);
  if (a instanceof AstExprBinary && b instanceof AstExprBinary) return a.op === b.op && similar(a.left, b.left) && similar(a.right, b.right);
  if (a instanceof AstExprTypeAssertion && b instanceof AstExprTypeAssertion) return similar(a.expr, b.expr);
  if (a instanceof AstExprIfElse && b instanceof AstExprIfElse) {
    return similar(a.condition, b.condition) && similar(a.trueExpr, b.trueExpr) && similar(a.falseExpr, b.falseExpr);
  }
  if (a instanceof AstExprInterpString && b instanceof AstExprInterpString) {
    if (a.strings.length !== b.strings.length || a.expressions.length !== b.expressions.length) return false;
    return a.strings.every((s, i) => s === b.strings[i]) && a.expressions.every((e, i) => similar(e, b.expressions[i]!));
  }
  return false;
}

function similar(a: AstExpr, b: AstExpr): boolean {
  if (a.kind !== b.kind) return false;
  const leaf = similarLeaf(a, b);
  if (leaf !== undefined) return leaf;
  const sparkdown = similarSparkdown(a, b);
  if (sparkdown !== undefined) return sparkdown;
  return similarCompound(a, b);
}

export function lintDuplicateConditions(root: AstNode, offsets: Offsets, out: LuauLint[], narrative: (stat: AstStatIf) => boolean = () => false): void {
  const MAX_DISTANCE = 5;
  const detect = (conditions: AstExpr[]) => {
    for (let i = 0; i < conditions.length; i++) {
      for (let j = Math.max(i, MAX_DISTANCE) - MAX_DISTANCE; j < i; j++) {
        if (!similar(conditions[j]!, conditions[i]!)) continue;
        const here = conditions[i]!.location;
        const there = conditions[j]!.location.begin;
        out.push({
          code: "DuplicateCondition",
          ...offsets.range(here),
          message:
            here.begin.line === there.line
              ? `Condition has already been checked on column ${there.column + 1}`
              : `Condition has already been checked on line ${offsets.line(there) + 1}`,
        });
        break;
      }
    }
  };
  const chain = (expr: AstExpr, op: BinaryOp, conditions: AstExpr[]) => {
    if (expr instanceof AstExprBinary && expr.op === op) {
      chain(expr.left, op, conditions);
      chain(expr.right, op, conditions);
    } else if (expr instanceof AstExprGroup) chain(expr.expr, op, conditions);
    else conditions.push(expr);
  };
  const visitor = {
    visit(node: AstNode): boolean {
      if (isTypeNode(node)) return false;
      if (node instanceof AstStatIf) {
        if (!(node.elsebody instanceof AstStatIf)) return true;
        const conditions: AstExpr[] = [];
        for (let head: AstStatIf | undefined = node; head; ) {
          visitAst(head.condition, visitor);
          visitAst(head.thenbody, visitor);
          conditions.push(head.condition);
          if (head.elsebody instanceof AstStatIf) {
            head = head.elsebody;
            continue;
          }
          if (head.elsebody) visitAst(head.elsebody, visitor);
          head = undefined;
        }
        if (!narrative(node)) detect(conditions);
        return false;
      }
      if (node instanceof AstExprIfElse) {
        if (!(node.falseExpr instanceof AstExprIfElse)) return true;
        const conditions: AstExpr[] = [];
        for (let head: AstExprIfElse | undefined = node; head; ) {
          visitAst(head.condition, visitor);
          visitAst(head.trueExpr, visitor);
          conditions.push(head.condition);
          if (head.falseExpr instanceof AstExprIfElse) {
            head = head.falseExpr;
            continue;
          }
          visitAst(head.falseExpr, visitor);
          head = undefined;
        }
        detect(conditions);
        return false;
      }
      if (node instanceof AstExprBinary) {
        if (node.op !== BinaryOp.And && node.op !== BinaryOp.Or) return true;
        if (node.op === BinaryOp.Or) {
          const la = node.left instanceof AstExprBinary ? node.left : undefined;
          if (la && la.op === BinaryOp.And) {
            const lb = la.left instanceof AstExprBinary ? la.left : undefined;
            const rb = la.right instanceof AstExprBinary ? la.right : undefined;
            if (!(lb && lb.op === BinaryOp.And) && !(rb && rb.op === BinaryOp.And)) {
              visitAst(la.left, visitor);
              visitAst(la.right, visitor);
              visitAst(node.right, visitor);
              return false;
            }
          }
        }
        const conditions: AstExpr[] = [];
        chain(node, node.op, conditions);
        detect(conditions);
        return false;
      }
      return true;
    },
  };
  visitAst(root, visitor);
}

function formatNumber(value: number) {
  return String(Number(value.toPrecision(6)));
}

function constantOf(expr: AstExpr): AstExprConstantNumber | undefined {
  return expr instanceof AstExprConstantNumber ? expr : undefined;
}

const BACKWARDS = "For loop should iterate backwards; did you forget to specify -1 as step?";

export function lintForRanges(root: AstNode, offsets: Offsets, out: LuauLint[]): void {
  visitAst(root, {
    visit(node) {
      if (isTypeNode(node)) return false;
      if (!(node instanceof AstStatFor) || node.step) return true;
      const fc = constantOf(node.from);
      const tc = constantOf(node.to);
      const fu = node.from instanceof AstExprUnary && node.from.op === UnaryOp.Len;
      const tu = node.to instanceof AstExprUnary && node.to.op === UnaryOp.Len;
      let message: string | undefined;
      if (fu && tc && tc.value === 1) message = BACKWARDS;
      else if (fc && tc && fc.value > tc.value) message = BACKWARDS;
      else if (fc && tc && fc.value + Math.floor(tc.value - fc.value) !== tc.value) {
        message = `For loop ends at ${formatNumber(fc.value + Math.floor(tc.value - fc.value))} instead of ${formatNumber(tc.value)}; did you forget to specify step?`;
      } else if (fc && tu && fc.value === 0) message = "For loop starts at 0, but arrays start at 1";
      else if (fu && tc && tc.value === 0) message = `${BACKWARDS} Also consider changing 0 to 1 since arrays start at 1`;
      if (message) out.push({ code: "ForRange", from: offsets.of(node.from.location.begin), to: offsets.of(node.to.location.end), message });
      return true;
    },
  });
}

const isComparison = (op: BinaryOp) =>
  op === BinaryOp.CompareEq || op === BinaryOp.CompareNe || op === BinaryOp.CompareLt || op === BinaryOp.CompareLe || op === BinaryOp.CompareGt || op === BinaryOp.CompareGe;
const isEquality = (op: BinaryOp) => op === BinaryOp.CompareEq || op === BinaryOp.CompareNe;
const isNot = (expr: AstExpr) => expr instanceof AstExprUnary && expr.op === UnaryOp.Not;

export function lintExpressionPrecedence(root: AstNode, offsets: Offsets, out: LuauLint[], errors: readonly { location: Location }[]): void {
  visitAst(root, {
    visit(node) {
      if (isTypeNode(node)) return false;
      if (!(node instanceof AstExprBinary) || errors.some((error) => node.location.overlaps(error.location))) return true;
      if (node.op === BinaryOp.Or && node.left instanceof AstExprBinary && node.left.op === BinaryOp.And) {
        const alternative = node.left.right;
        const alt = alternative instanceof AstExprConstantNil ? "nil" : alternative instanceof AstExprConstantBool && !alternative.value ? "false" : undefined;
        if (alt) {
          out.push({
            code: "MisleadingAndOr",
            ...offsets.range(node.location),
            message: `The and-or expression always evaluates to the second alternative because the first alternative is ${alt}; consider using if-then-else expression instead`,
          });
        }
      }
      if (!isComparison(node.op)) return true;
      const op = binaryOpToString(node.op);
      if (isNot(node.left) && !isNot(node.right)) {
        out.push({
          code: "ComparisonPrecedence",
          ...offsets.range(node.location),
          message: isEquality(node.op)
            ? `not X ${op} Y is equivalent to (not X) ${op} Y; consider using X ${node.op === BinaryOp.CompareEq ? "~=" : "=="} Y, or add parentheses to silence`
            : `not X ${op} Y is equivalent to (not X) ${op} Y; add parentheses to silence`,
        });
      } else if (node.left instanceof AstExprBinary && isComparison(node.left.op)) {
        const left = binaryOpToString(node.left.op);
        out.push({
          code: "ComparisonPrecedence",
          ...offsets.range(node.location),
          message: isEquality(node.left.op) || isEquality(node.op)
            ? `X ${left} Y ${op} Z is equivalent to (X ${left} Y) ${op} Z; add parentheses to silence`
            : `X ${left} Y ${op} Z is equivalent to (X ${left} Y) ${op} Z; did you mean X ${left} Y and Y ${op} Z?`,
        });
      }
      return true;
    },
  });
}

export function lintIntegerParsing(root: AstNode, text: string, offsets: Offsets, out: LuauLint[], errors: readonly { location: Location }[]): void {
  visitAst(root, {
    visit(node) {
      if (isTypeNode(node)) return false;
      if (!(node instanceof AstExprConstantNumber) || errors.some((error) => node.location.overlaps(error.location))) return true;
      const range = offsets.range(node.location);
      if (/[A-Za-z0-9_.]/.test(text[range.to] ?? "")) return true;
      const literal = text.slice(range.from, range.to).replaceAll("_", "");
      if (!/^(0[bB][01]+|0[xX][0-9a-fA-F]+|[0-9]+)$/.test(literal)) return true;
      if (integerLiteralOverflows(literal)) {
        const spelling = /^0[bB]/.test(literal) ? "Binary" : "Hexadecimal";
        out.push({ code: "IntegerParsing", ...range, message: `${spelling} number literal exceeded available precision and was truncated to 2^64` });
        return true;
      }
      const value = numberLiteralValue(literal);
      if (Number.isSafeInteger(value)) return true;
      if (!Number.isFinite(value) || BigInt(value) !== BigInt(literal)) {
        out.push({ code: "IntegerParsing", ...range, message: "Number literal exceeded available precision and was truncated to closest representable number" });
      }
      return true;
    },
  });
}

function repeatedIndices(listed: number): (index: number, line: number) => string | undefined {
  const lines = new Map<number, number>();
  return (index, line) => {
    if (!Number.isInteger(index)) return undefined;
    if (index >= 1 && index <= listed) return `Table index ${index} is a duplicate; previously defined as a list entry`;
    if (index < 0 || index > 2147483647) return undefined;
    const previous = lines.get(index);
    if (previous) return `Table index ${index} is a duplicate; previously defined at line ${previous}`;
    lines.set(index, line);
    return undefined;
  };
}

export function lintNumberedBlocks(blocks: readonly NumberedBlock[], lineOf: (offset: number) => number, out: LuauLint[]): void {
  for (const { listed, keys } of blocks) {
    const repeatedIndexMessage = repeatedIndices(listed);
    for (const { value, from, to } of keys) {
      const message = repeatedIndexMessage(value, lineOf(from) + 1);
      if (message) out.push({ code: "TableLiteral", from, to, message });
    }
  }
}

export function lintTableLiterals(root: AstNode, offsets: Offsets, out: LuauLint[], errors: readonly { location: Location }[]): void {
  const line = (location: Location) => offsets.line(location.begin) + 1;
  visitAst(root, {
    visit(node) {
      if ((node instanceof AstExprTable || node instanceof AstTypeTable) && errors.some((error) => node.location.overlaps(error.location))) return true;
      if (node instanceof AstExprTable) {
        const repeatedIndexMessage = repeatedIndices(node.items.filter((item) => item.kind === TableItemKind.List).length);
        const names = new Map<string, number>();
        for (const { key } of node.items) {
          if (key instanceof AstExprConstantString) {
            const previous = names.get(key.value);
            if (previous) out.push({ code: "TableLiteral", ...offsets.range(key.location), message: `Table field '${decodeBytes(key.value)}' is a duplicate; previously defined at line ${previous}` });
            else names.set(key.value, line(key.location));
          } else if (key instanceof AstExprConstantNumber) {
            const message = repeatedIndexMessage(key.value, line(key.location));
            if (message) out.push({ code: "TableLiteral", ...offsets.range(key.location), message });
          }
        }
      } else if (node instanceof AstTypeTable) {
        const names = new Map<string, { access: AstTableAccess; location: Location }>();
        for (const prop of node.props) {
          const previous = names.get(prop.name);
          if (!previous) {
            names.set(prop.name, { access: prop.access, location: prop.location });
            continue;
          }
          if (!(previous.access & prop.access)) {
            previous.access |= prop.access;
            continue;
          }
          const at = line(previous.location);
          if (previous.access === prop.access) out.push({ code: "TableLiteral", ...offsets.range(prop.location), message: `Table type field '${decodeBytes(prop.name)}' is a duplicate; previously defined at line ${at}` });
          else if (previous.access === AstTableAccess.ReadWrite) out.push({ code: "TableLiteral", ...offsets.range(prop.location), message: `Table type field '${decodeBytes(prop.name)}' is already read-write; previously defined at line ${at}` });
          else out.push({ code: "TableLiteral", ...offsets.range(previous.location), message: `Table type field '${decodeBytes(prop.name)}' already has a ${previous.access === AstTableAccess.Read ? "read" : "write"} type defined at line ${at}` });
        }
      }
      return true;
    },
  });
}

const MULTIPLE_RESULTS = new Set(["string.find", "string.gsub", "math.frexp", "math.modf", "utf8.len", "utf8.codes", "coroutine.close"]);

function isConstant(expr: AstExpr | undefined, value: number): boolean {
  return expr instanceof AstExprConstantNumber && expr.value === value;
}

function isLength(expr: AstExpr, table: AstExpr): boolean {
  return expr instanceof AstExprUnary && expr.op === UnaryOp.Len && similar(expr.expr, table);
}

function lintTableInsert(
  args: readonly AstExpr[],
  report: (code: LuauLintCode, expr: AstExpr, message: string) => void,
  zero: (name: string, expr: AstExpr) => void,
): void {
  if (args.length === 2) {
    const tail = args[1];
    if (tail instanceof AstExprCall && !tail.self && tail.func instanceof AstExprIndexName && tail.func.expr instanceof AstExprGlobal && MULTIPLE_RESULTS.has(`${tail.func.expr.name}.${tail.func.index}`)) {
      report("TableOperations", tail, "table.insert may change behavior if the call returns more than one result; consider adding parentheses around second argument");
    }
    return;
  }
  if (args.length < 3) return;
  const position = args[1]!;
  if (isConstant(position, 0)) zero("insert", position);
  if (isLength(position, args[0]!)) {
    report("TableOperations", position, "table.insert will insert the value before the last element, which is likely a bug; consider removing the second argument or wrap it in parentheses to silence");
  }
  if (position instanceof AstExprBinary && position.op === BinaryOp.Add && isLength(position.left, args[0]!) && isConstant(position.right, 1)) {
    report("TableOperations", position, "table.insert will append the value to the table; consider removing the second argument for efficiency");
  }
}

function lintTableOperation(
  index: string,
  args: readonly AstExpr[],
  report: (code: LuauLintCode, expr: AstExpr, message: string) => void,
  zero: (name: string, expr: AstExpr) => void,
): void {
  if (index === "insert") {
    lintTableInsert(args, report, zero);
  } else if (index === "remove" && args.length >= 2) {
    const position = args[1]!;
    if (isConstant(position, 0)) zero("remove", position);
    if (position instanceof AstExprBinary && position.op === BinaryOp.Sub && isLength(position.left, args[0]!) && isConstant(position.right, 1)) {
      report("TableOperations", position, "table.remove will remove the value before the last element, which is likely a bug; consider removing the second argument or wrap it in parentheses to silence");
    }
  } else if (index === "move" && args.length >= 4) {
    if (isConstant(args[1], 0)) zero("move", args[1]!);
    else if (isConstant(args[3], 0)) zero("move", args[3]!);
  } else if (index === "create" && args.length === 2) {
    const value = args[1]!;
    const literal = value instanceof AstExprTypeAssertion ? value.expr : value;
    if (literal instanceof AstExprTable) report("TableOperations", literal, "table.create with a table literal will reuse the same object for all elements; consider using a for loop instead");
  }
}

export function lintStdlibCalls(
  root: AstNode,
  text: string,
  offsets: Offsets,
  out: LuauLint[],
  errors: readonly { location: Location }[],
  localNames?: ReadonlySet<string>,
): void {
  const report = (code: LuauLintCode, expr: AstExpr, message: string) => out.push({ code, ...offsets.range(expr.location), message });
  const zero = (name: string, expr: AstExpr) => report("TableOperations", expr, `table.${name} uses index 0 but arrays are 1-based; did you mean 1 instead?`);
  const runtimeValue = (literal: AstExprConstantString) => {
    const { from, to } = offsets.range(literal.location);
    return stringLiteralValue(text.slice(from, to), literal.quoteStyle === QuoteStyle.QuotedRaw);
  };
  const formatString = (literal: AstExprConstantString, message: string) => report("FormatString", literal, message);
  visitAst(root, {
    visit(node) {
      if (isTypeNode(node)) return false;
      if (!(node instanceof AstExprCall) || errors.some((error) => node.location.overlaps(error.location))) return true;
      const global = node.func instanceof AstExprIndexName ? node.func.expr : node.func;
      if (localNames && global instanceof AstExprGlobal && localNames.has(global.name)) return true;
      lintFormatStringCall(node, runtimeValue, formatString);
      if (node.self) return true;
      const { func, args } = node;
      if (func instanceof AstExprGlobal && (func.name === "getfenv" || func.name === "setfenv") && args[0] instanceof AstExprConstantNumber) { // not a node name
        report("DeprecatedApi", node, `Function '${func.name}' is deprecated${func.name === "getfenv" ? "; consider using 'debug.info' instead" : ""}`);
      }
      if (func instanceof AstExprIndexName && func.expr instanceof AstExprGlobal && func.expr.name === "table") { // not a node name
        lintTableOperation(func.index, args, report, zero);
      }
      return true;
    },
  });
}
