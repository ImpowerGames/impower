import { constantNumber } from "../../lower/define/configDefineEval";
import { branchesOf } from "../../typecheck/bridge/logicalValues";
import { AstStatStoreAssign } from "../../typecheck/bridge/SparkdownReading";
import {
  AstExprBinary,
  AstExprCall,
  AstExprConstantBool,
  AstExprConstantNil,
  AstExprConstantNumber,
  AstExprConstantString,
  AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  AstExprIfElse,
  AstExprIndexExpr,
  AstExprIndexName,
  AstExprLocal,
  AstExprSparkdownNew,
  AstExprTable,
  AstExprTypeAssertion,
  AstExprUnary,
  AstStatAssign,
  AstStatLocal,
  AstType,
  AstTypeSingletonBool,
  AstTypeSingletonString,
  AstTypeTypeof,
  BinaryOp,
  TableItemKind,
  UnaryOp,
  visitAst,
  type AstExpr,
  type AstExprTableItem,
  type AstNode,
  type AstStatBlock,
} from "../../typecheck/luau/Ast";
import type { Location } from "../../typecheck/luau/Location";
import { ANY, type Followed, HIDDEN, isNumbered, itemNamed, MOST_PARTS, StartingTables, type StartSources, startsUnknown, textKey, valueOf } from "./startingTables";
import { type FieldPath, isItemKey, keysIn } from "./writtenFields";

export interface Mention {
  path: FieldPath;
  use: "items" | "replaced" | "any";
  by: string | undefined;
}

export interface WordSources extends StartSources {
  mentions(uri: string, name: string): readonly Mention[];
}

export interface OwnFile {
  uri: string;
  at: Location;
}

interface Place {
  read: AstExpr;
  isShared: boolean;
}

interface Choices {
  ifTrue: readonly AstExpr[];
  others: readonly AstExpr[];
}

const field = (holder: AstExpr, key: string): AstExpr => new AstExprIndexName(HIDDEN, holder, key, HIDDEN, HIDDEN.begin, ".");

const isPlain = (value: AstExpr | undefined): boolean => value instanceof AstExprConstantString || value instanceof AstExprConstantBool || value instanceof AstExprConstantNumber;

const isPlainList = (value: AstExpr | undefined): boolean => value instanceof AstExprTable && value.items.every((item) => isNumbered(item) && isPlain(item.value));

const isFalsy = (value: AstExpr | AstType): boolean => value instanceof AstExprConstantNil || (value instanceof AstExprConstantBool && !value.value);

function partsIfTrue(expr: AstExpr): readonly AstExpr[] {
  if (expr instanceof AstExprGroup) return partsIfTrue(expr.expr);
  if (!(expr instanceof AstExprBinary) || (expr.op !== BinaryOp.Or && expr.op !== BinaryOp.And)) return [expr];
  return [...(expr.op === BinaryOp.Or ? partsIfTrue(expr.left) : []), ...partsIfTrue(expr.right)];
}

function choicesOf(expr: AstExpr): Choices | undefined {
  if (expr instanceof AstExprIfElse) return { ifTrue: [], others: [expr.trueExpr, expr.falseExpr] };
  return expr instanceof AstExprBinary && expr.op === BinaryOp.Or ? { ifTrue: partsIfTrue(expr.left), others: [expr.right] } : undefined;
}

function fieldAt(value: AstExpr | undefined, [key, ...inner]: FieldPath): AstExpr | undefined {
  if (value instanceof AstExprGroup) return fieldAt(value.expr, key === undefined ? [] : [key, ...inner]);
  if (key === undefined) return value;
  return value instanceof AstExprTable ? fieldAt(itemNamed(value, key)?.value, inner) : undefined;
}

const LIST_CALLS: ReadonlySet<string> = new Set(["ipairs", "pairs", "next", "table.insert", "table.remove", "table.concat", "table.find", "table.sort", "table.unpack"]);

function calledName(func: AstExpr): string | undefined {
  if (func instanceof AstExprIndexName) return func.expr instanceof AstExprGlobal ? `${func.expr.name}.${func.index}` : undefined;
  return func instanceof AstExprGlobal ? func.name : undefined;
}

function listsUsedIn(node: AstNode, targets: ReadonlySet<AstNode>): readonly AstExpr[] {
  if (node instanceof AstExprIndexExpr) return constantNumber(node.index) !== null || !(targets.has(node) || node.index instanceof AstExprConstantString) ? [node.expr] : [];
  if (node instanceof AstExprUnary) return node.op === UnaryOp.Len ? [node.expr] : [];
  return node instanceof AstExprCall && LIST_CALLS.has(calledName(node.func) ?? "") ? node.args.slice(0, 1) : [];
}

function valuesIn(expr: AstExpr): readonly AstExpr[] {
  const inner = expr instanceof AstExprTypeAssertion || expr instanceof AstExprIndexExpr ? [expr.expr] : branchesOf(expr);
  return [expr, ...inner.flatMap(valuesIn)];
}

export function mentionsIn({ body }: AstStatBlock): ReadonlyMap<string, readonly Mention[]> {
  const found = new Map<string, Mention[]>();
  const read = (root: AstNode, owner?: string, values?: ReadonlySet<AstNode>) => {
    const taken = new Set<AstNode>();
    const lists = new Set<AstNode>();
    const targets = new Set<AstNode>();
    const mention = (expr: AstExpr, path: FieldPath, use: Mention["use"], by: string | undefined): void => {
      taken.add(expr);
      if (expr instanceof AstExprIndexName) return mention(expr.expr, [expr.index, ...path], use, by);
      const name = expr instanceof AstExprGlobal ? expr.name : expr instanceof AstExprLocal && expr.local.isConst ? expr.local.name : undefined;
      if (name !== undefined) found.set(name, [...(found.get(name) ?? []), { path, use, by }]);
      else taken.delete(expr);
    };
    visitAst(root, {
      visit(node) {
        if (node instanceof AstStatAssign) for (const target of node.vars) targets.add(target);
        for (const list of listsUsedIn(node, targets)) lists.add(list);
        if (!taken.has(node) && (node instanceof AstExprIndexName || node instanceof AstExprGlobal || node instanceof AstExprLocal)) mention(node, [], lists.has(node) ? "items" : targets.has(node) ? "replaced" : "any", values?.has(node) ? owner : undefined);
        return true;
      },
    });
  };
  const readStart = (owner: string, value: AstExpr | undefined) => value && read(value, owner, new Set(valuesIn(value)));
  for (const stat of body) {
    if (stat instanceof AstStatStoreAssign || (stat instanceof AstStatLocal && stat.isConst)) stat.vars.forEach(({ name }, at) => readStart(name, stat.values[at]));
    else read(stat);
  }
  return found;
}

class StartingWords extends StartingTables {
  private words = 0;
  private isOpen = false;

  constructor(
    private readonly all: WordSources,
    onlyAnnotated: boolean,
    private readonly own: OwnFile,
  ) {
    super(all, { onlyAnnotated, keepsWords: true });
  }

  valueFor(value: AstExpr): AstExpr | undefined {
    const { uri } = this.own;
    const followed = this.follow({ uri, from: value, links: [] });
    const place = followed && this.placeBy(followed, 0);
    if (!place || startsUnknown(followed) || followed.links.some((link) => link.uri !== uri)) return undefined;
    const given = this.ownValue(followed, place);
    return this.words > 0 && !this.isOpen && this.parts <= MOST_PARTS ? given : undefined;
  }

  private placeBy({ links }: Followed, outside: number): Place | undefined {
    const link = links.slice(outside).find(({ uri, path }) => uri === this.own.uri && !path.some(isItemKey));
    return link && { read: link.path.reduce(field, new AstExprGlobal(HIDDEN, link.name)), isShared: false };
  }

  private mayGrow({ links }: Followed): boolean {
    const names = new Set(links.map(({ name }) => name));
    return [...names].some((name) => {
      const start = this.all.startOf(name)?.value;
      return this.all.mentions(this.own.uri, name).some(({ path, use, by }) => {
        const value = fieldAt(start, path);
        return !(by !== undefined && names.has(by)) && !isPlain(value) && !(use === "items" && isPlainList(value)) && !(use === "replaced" && value);
      });
    });
  }

  private ownTable(followed: Followed, table: AstExprTable, place: Place): AstExpr {
    if (++this.parts > MOST_PARTS) return this.asRead(place);
    this.isOpen ||= this.mayGrow(followed);
    const { words } = this;
    const keys = keysIn(table);
    const items = table.items
      .filter((item) => !(item.key instanceof AstExprConstantString) || itemNamed(table, item.key.value) === item)
      .flatMap((item) => this.ownItem(this.inside(followed, item.value, keys.get(item)!), item, place) ?? []);
    return this.words === words && !place.isShared ? this.asRead(place) : new AstExprTable(this.own.at, items);
  }

  private ownItem(inside: Followed, item: AstExprTableItem, { read, isShared }: Place): AstExprTableItem | undefined {
    const { key } = item;
    const isNamed = key instanceof AstExprConstantString;
    if (!isNamed && !isNumbered(item)) {
      this.isOpen = true;
      return undefined;
    }
    const held = this.follow(inside);
    const at = isNamed ? field(read, key.value) : new AstExprIndexExpr(HIDDEN, read, new AstExprConstantNumber(HIDDEN, 1));
    const value = this.ownValue(held, this.placeOf(held, inside, { read: at, isShared: isShared || !isNamed }));
    return isNamed ? { kind: TableItemKind.Record, key: textKey(key.value), value } : { kind: TableItemKind.List, key: undefined, value };
  }

  private placeOf(held: Followed | undefined, { links }: Followed, place: Place): Place {
    return (held && place.isShared && this.placeBy(held, links.length)) || place;
  }

  private ownValue(followed: Followed | undefined, place: Place): AstExpr {
    if (!followed) return this.asRead(place);
    const { from, uri } = followed;
    const { at } = this.own;
    if (startsUnknown(followed)) return place.isShared ? valueOf(ANY, at) : this.asRead(place);
    if (from instanceof AstExprTable) return uri === this.own.uri ? this.ownTable(followed, from, place) : this.otherTable(followed);
    const isDefinition = this.definitionAt(from instanceof AstExprSparkdownNew && from.definition ? from.definition : from) !== undefined;
    if (place.isShared && isDefinition) return this.placed(this.valueFrom(followed));
    if (isDefinition || from instanceof AstType || from instanceof AstExprFunction) return this.asRead(place);
    const choices = choicesOf(from);
    if (choices) return this.ownChoice(followed, choices, place);
    const type = this.plainType(followed, from);
    if (type instanceof AstTypeSingletonString || type instanceof AstTypeSingletonBool) this.words += 1;
    return type === ANY ? this.asRead(place) : valueOf(type, at);
  }

  private otherTable(followed: Followed): AstExpr {
    this.words += 1;
    return this.placed(this.valueFrom(followed));
  }

  private ownChoice(followed: Followed, { ifTrue, others }: Choices, { read }: Place): AstExpr {
    if (++this.parts > MOST_PARTS) return this.asRead({ read, isShared: true });
    const follow = (from: AstExpr) => this.follow({ ...followed, from });
    const choices = [...ifTrue.map(follow).filter((choice) => !choice || !isFalsy(choice.from)), ...others.map(follow)];
    return choices
      .map((choice) => this.ownValue(choice, this.placeOf(choice, followed, { read, isShared: true })))
      .reduce((either, or) => new AstExprIfElse(this.own.at, valueOf(ANY), true, either, true, or));
  }

  private placed(value: AstExpr): AstExpr {
    return valueOf(new AstTypeTypeof(HIDDEN, value), this.own.at);
  }

  private asRead({ read }: Place): AstExpr {
    return this.placed(read);
  }
}

export const startingWords = (sources: WordSources, value: AstExpr, onlyAnnotated: boolean, own: OwnFile): AstExpr | undefined => new StartingWords(sources, onlyAnnotated, own).valueFor(value);
