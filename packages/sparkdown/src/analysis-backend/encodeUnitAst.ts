import {
  AstExpr,
  AstExprSparkdownNew,
  AstExprSparkdownPicture,
  AstStat,
  type AstArgumentName,
  type AstAttr,
  type AstExprBinary,
  AstExprCall,
  type AstExprConstantBool,
  type AstExprConstantNumber,
  type AstExprConstantString,
  AstExprError,
  type AstExprFunction,
  AstExprGlobal,
  AstExprGroup,
  type AstExprIfElse,
  type AstExprIndexExpr,
  type AstExprIndexName,
  type AstExprInstantiate,
  type AstExprInterpString,
  AstExprLocal,
  type AstExprTable,
  type AstExprTypeAssertion,
  type AstExprUnary,
  type AstGenericType,
  type AstGenericTypePack,
  type AstLocal,
  type AstNode,
  type AstStatAssign,
  AstStatBlock,
  type AstStatCompoundAssign,
  type AstStatDeclareExternType,
  type AstStatDeclareFunction,
  type AstStatDeclareGlobal,
  type AstStatError,
  AstStatExpr,
  type AstStatFor,
  type AstStatForIn,
  type AstStatFunction,
  AstStatIf,
  type AstStatLocal,
  type AstStatLocalFunction,
  type AstStatRepeat,
  type AstStatReturn,
  type AstStatTypeAlias,
  type AstStatTypeFunction,
  type AstStatWhile,
  type AstTableIndexer,
  type AstTypeError,
  type AstTypeFunction,
  type AstTypeGroup,
  type AstTypeIntersection,
  type AstTypeList,
  type AstTypeOrPack,
  type AstTypePackExplicit,
  type AstTypePackGeneric,
  type AstTypePackVariadic,
  type AstTypeReference,
  type AstTypeSingletonBool,
  type AstTypeSingletonString,
  type AstTypeTable,
  type AstTypeTypeof,
  type AstTypeUnion,
} from "../compiler/typecheck/luau/Ast";
import type { StoryRead, StoryStatement, StoryStatements, UnfinishedStoryRead } from "./contract";
import { sparkdownValue, type SparkdownValue } from "../compiler/typecheck/luau/AstUtils";
import { isHiddenLine } from "../compiler/typecheck/bridge/LuauDocumentChecker";
import { armFlowOf } from "../compiler/typecheck/luau/DataFlowGraph";
import { Location, type Position } from "../compiler/typecheck/luau/Location";

export const UNIT_AST_FORMAT = 4;

const enum StoryUse {
  ForDefinitions,
  ForTypes,
  ForLists,
}

export const UNIT_AST_TAGS = [
  "Absent",
  "ExprGroup",
  "ExprConstantNil",
  "ExprConstantBool",
  "ExprConstantNumber",
  "ExprConstantString",
  "ExprLocal",
  "ExprGlobal",
  "ExprVarargs",
  "ExprCall",
  "ExprIndexName",
  "ExprIndexExpr",
  "ExprFunction",
  "ExprTable",
  "ExprUnary",
  "ExprBinary",
  "ExprTypeAssertion",
  "ExprIfElse",
  "ExprInterpString",
  "ExprInstantiate",
  "ExprError",
  "StatBlock",
  "StatIf",
  "StatWhile",
  "StatRepeat",
  "StatBreak",
  "StatContinue",
  "StatReturn",
  "StatExpr",
  "StatLocal",
  "StatFor",
  "StatForIn",
  "StatAssign",
  "StatCompoundAssign",
  "StatFunction",
  "StatLocalFunction",
  "StatTypeAlias",
  "StatTypeFunction",
  "StatDeclareGlobal",
  "StatDeclareFunction",
  "StatDeclareExternType",
  "StatError",
  "TypeReference",
  "TypeTable",
  "TypeFunction",
  "TypeTypeof",
  "TypeOptional",
  "TypeUnion",
  "TypeIntersection",
  "TypeError",
  "TypeSingletonBool",
  "TypeSingletonString",
  "TypeGroup",
  "TypePackExplicit",
  "TypePackVariadic",
  "TypePackGeneric",
  "Attr",
  "GenericType",
  "GenericTypePack",
  "AnyValue",
  "StringValue",
  "StoryTextValue",
  "NewValue",
] as const;

type Tag = (typeof UNIT_AST_TAGS)[number];

const TAG_NUMBERS: ReadonlyMap<string, number> = new Map(UNIT_AST_TAGS.map((tag, index) => [tag, index]));

const VALUE_TAGS: Readonly<Record<SparkdownValue["type"], Tag>> = { any: "AnyValue", string: "StringValue", storyText: "StoryTextValue" };

const nameEncoder = new TextEncoder();
const realBytes = new Uint8Array(8);
const realView = new DataView(realBytes.buffer);

class ByteWriter {
  private bytes = new Uint8Array(1024);
  private length = 0;

  private reserve(extra: number): void {
    if (this.length + extra <= this.bytes.length) return;
    const grown = new Uint8Array(Math.max(this.bytes.length * 2, this.length + extra));
    grown.set(this.bytes.subarray(0, this.length));
    this.bytes = grown;
  }

  number(value: number): void {
    this.reserve(5);
    let rest = value >>> 0;
    while (rest > 127) {
      this.bytes[this.length++] = (rest & 127) | 128;
      rest >>>= 7;
    }
    this.bytes[this.length++] = rest;
  }

  real(value: number): void {
    realView.setFloat64(0, value, true);
    this.raw(realBytes);
  }

  raw(value: Uint8Array): void {
    this.reserve(value.length);
    this.bytes.set(value, this.length);
    this.length += value.length;
  }

  written(): Uint8Array {
    return this.bytes.subarray(0, this.length);
  }
}

function luauFlowOfArms(stat: AstStatExpr): AstStat | undefined {
  const flow = armFlowOf(stat);
  if (!flow) return undefined;
  const { begin, end } = stat.location;
  const value = new AstExprGroup(stat.expr.location, stat.expr);
  return flow.blocks.reduceRight<AstStat | undefined>((rest, block, i) => {
    if (!rest && flow.alwaysRunsOne) return block;
    const from = i === 0 ? begin : block.location.begin;
    return new AstStatIf(new Location(from, end), value, block, rest, new Location(from, from), undefined);
  }, undefined);
}

class UnitAstEncoder {
  private readonly body = new ByteWriter();
  private readonly stringIds = new Map<string, number>();
  private readonly strings: Uint8Array[] = [];
  private readonly localIds = new Map<AstLocal, number>();

  private storyRead: StoryRead | UnfinishedStoryRead | undefined;
  private readonly holes = new Set<AstNode>();

  constructor(
    private readonly firstLine: number,
    private readonly story: StoryStatements,
  ) {}

  encode(root: AstStatBlock): Uint8Array {
    this.node(root);
    const encoded = new ByteWriter();
    encoded.number(UNIT_AST_FORMAT);
    encoded.number(this.strings.length);
    for (const bytes of this.strings) {
      encoded.number(bytes.length);
      encoded.raw(bytes);
    }
    encoded.raw(this.body.written());
    return encoded.written().slice();
  }

  private string(key: string, encode: () => Uint8Array): void {
    let id = this.stringIds.get(key);
    if (id === undefined) {
      id = this.strings.length;
      this.stringIds.set(key, id);
      this.strings.push(encode());
    }
    this.body.number(id);
  }
  private name(value: string): void {
    this.string(`n${value}`, () => nameEncoder.encode(value));
  }
  private characters(value: string): void {
    this.string(`b${value}`, () => Uint8Array.from(value, (character) => character.charCodeAt(0)));
  }
  private flag(value: boolean): void {
    this.body.number(value ? 1 : 0);
  }
  private position(value: Position): void {
    this.body.number(isHiddenLine(value.line) ? value.line : Math.max(0, value.line - (this.storyRead?.firstLine ?? this.firstLine)));
    this.body.number(value.column);
  }
  private location(value: Location): void {
    this.position(value.begin);
    this.position(value.end);
  }
  private optional<T>(value: T | undefined, write: (value: T) => void): void {
    this.flag(value !== undefined);
    if (value !== undefined) write(value);
  }
  private readonly writeLocation = (value: Location): void => this.location(value);
  private readonly writeName = (value: string): void => this.name(value);
  private readonly writeNode = (value: AstNode): void => this.node(value);
  private readonly writeLocal = (value: AstLocal): void => this.local(value);

  private readonly writeStoryStatement = (statement: StoryStatement): void => {
    this.body.number(statement.at);
    if ("forgotten" in statement) {
      this.node(undefined);
      this.list(statement.forgotten, this.writeLocal);
      return;
    }
    this.storyRead = statement;
    const isUnfinished = "unfinished" in statement;
    if (isUnfinished) for (const member of statement.members) this.holes.add(member);
    this.node(isUnfinished ? statement.unfinished : statement.expr);
    this.storyRead = undefined;
    this.body.number(isUnfinished ? StoryUse.ForLists : statement.displayed ? StoryUse.ForTypes : StoryUse.ForDefinitions);
  };

  private list<T>(values: readonly T[], write: (value: T) => void): void {
    this.body.number(values.length);
    for (const value of values) write(value);
  }
  private nodes(values: readonly AstNode[]): void {
    this.list(values, this.writeNode);
  }

  private local(value: AstLocal | undefined): void {
    if (!value) {
      this.body.number(0);
      return;
    }
    const known = this.localIds.get(value);
    if (known !== undefined) {
      this.body.number(known);
      return;
    }
    const id = this.localIds.size + 1;
    this.localIds.set(value, id);
    this.body.number(id);
    this.name(value.name);
    this.location(value.location);
    this.body.number(value.functionDepth);
    this.body.number(value.loopDepth);
    this.flag(value.isConst);
    this.flag(value.isExported);
    this.local(value.shadow);
    this.node(value.annotation);
  }

  private typeList(value: AstTypeList): void {
    this.nodes(value.types);
    this.node(value.tailType);
  }
  private typesOrPacks(values: readonly AstTypeOrPack[]): void {
    this.list(values, (value) => {
      this.flag(value.typePack !== undefined);
      this.node(value.typePack ?? value.type);
    });
  }
  private argumentName(value: AstArgumentName): void {
    this.name(value.name);
    this.location(value.location);
  }
  private indexer(value: AstTableIndexer | undefined): void {
    this.optional(value, (indexer) => {
      this.node(indexer.indexType);
      this.node(indexer.resultType);
      this.location(indexer.location);
      this.body.number(indexer.access);
      this.optional(indexer.accessLocation, this.writeLocation);
    });
  }

  private node(node: AstNode | undefined): void {
    if (!node) {
      this.body.number(0);
      return;
    }
    if (node instanceof AstExprSparkdownNew && node.definition) {
      this.body.number(TAG_NUMBERS.get("NewValue")!);
      this.location(node.location);
      this.nodes(node.args);
      this.node(node.definition);
      return;
    }
    if (node instanceof AstExprSparkdownPicture) {
      const story = this.storyRead;
      this.storyRead = undefined;
      this.node(node.base);
      this.storyRead = story;
      return;
    }
    const value = node instanceof AstExpr ? sparkdownValue(node) : undefined;
    if (value) {
      this.body.number(TAG_NUMBERS.get(VALUE_TAGS[value.type])!);
      this.location(node.location);
      this.nodes(value.operands);
      return;
    }
    const local = node instanceof AstExprGlobal ? this.storyRead?.locals.get(node.name) : undefined;
    if (local) {
      this.node(new AstExprLocal(node.location, local, false));
      return;
    }
    const flow = node instanceof AstStatExpr ? luauFlowOfArms(node) : undefined;
    if (flow) {
      this.node(flow);
      return;
    }
    const member = node instanceof AstExprCall && node.self ? node.func : node;
    if (this.holes.delete(member)) {
      this.node(new AstExprError(node.location, [member as AstExprIndexName], 0));
      return;
    }
    const tag = TAG_NUMBERS.get(node.kind);
    const write = this.writers[node.kind as Tag];
    if (tag === undefined || !write) throw new Error(`Unsupported unit AST node: ${node.kind}`);
    this.body.number(tag);
    this.location(node.location);
    write(node as never);
    if (node instanceof AstStat) this.flag(node.hasSemicolon);
  }

  private readonly writers: Partial<Record<Tag, (node: never) => void>> = {
    ExprGroup: (n: AstExprGroup) => this.node(n.expr),
    ExprConstantNil: () => {},
    ExprConstantBool: (n: AstExprConstantBool) => this.flag(n.value),
    ExprConstantNumber: (n: AstExprConstantNumber) => {
      this.body.real(n.value);
      this.flag(n.malformed);
    },
    ExprConstantString: (n: AstExprConstantString) => {
      this.characters(n.value);
      this.body.number(n.quoteStyle);
    },
    ExprLocal: (n: AstExprLocal) => {
      this.local(n.local);
      this.flag(n.upvalue);
    },
    ExprGlobal: (n: AstExprGlobal) => this.name(n.name),
    ExprVarargs: () => {},
    ExprCall: (n: AstExprCall) => {
      this.node(n.func);
      this.nodes(n.args);
      this.flag(n.self);
      this.typesOrPacks(n.typeArguments);
      this.location(n.argLocation);
    },
    ExprIndexName: (n: AstExprIndexName) => {
      this.node(n.expr);
      this.name(n.index);
      this.location(n.indexLocation);
      this.position(n.opPosition);
      this.flag(n.op === ":");
    },
    ExprIndexExpr: (n: AstExprIndexExpr) => {
      this.node(n.expr);
      this.node(n.index);
    },
    ExprFunction: (n: AstExprFunction) => {
      this.nodes(n.attributes);
      this.nodes(n.generics);
      this.nodes(n.genericPacks);
      this.local(n.self);
      this.list(n.args, this.writeLocal);
      this.flag(n.vararg);
      this.location(n.varargLocation);
      this.node(n.varargAnnotation);
      this.node(n.returnAnnotation);
      this.body.number(n.functionDepth);
      this.name(n.debugname);
      this.optional(n.argLocation, this.writeLocation);
      this.node(n.body);
    },
    ExprTable: (n: AstExprTable) =>
      this.list(n.items, (item) => {
        this.body.number(item.kind);
        this.node(item.key);
        this.node(item.value);
      }),
    ExprUnary: (n: AstExprUnary) => {
      this.body.number(n.op);
      this.node(n.expr);
    },
    ExprBinary: (n: AstExprBinary) => {
      this.body.number(n.op);
      this.node(n.left);
      this.node(n.right);
    },
    ExprTypeAssertion: (n: AstExprTypeAssertion) => {
      this.node(n.expr);
      this.node(n.annotation);
    },
    ExprIfElse: (n: AstExprIfElse) => {
      this.node(n.condition);
      this.flag(n.hasThen);
      this.node(n.trueExpr);
      this.flag(n.hasElse);
      this.node(n.falseExpr);
    },
    ExprInterpString: (n: AstExprInterpString) => {
      this.list(n.strings, (value) => this.characters(value));
      this.nodes(n.expressions);
    },
    ExprInstantiate: (n: AstExprInstantiate) => {
      this.node(n.expr);
      this.typesOrPacks(n.typeArguments);
    },
    ExprError: (n: AstExprError) => {
      this.nodes(n.expressions);
      this.body.number(n.messageIndex);
    },
    StatBlock: (n: AstStatBlock) => {
      this.nodes(n.body);
      this.flag(n.hasEnd);
      this.list(this.story.get(n) ?? [], this.writeStoryStatement);
    },
    StatIf: (n: AstStatIf) => {
      this.node(n.condition);
      this.node(n.thenbody);
      this.node(n.elsebody);
      this.optional(n.thenLocation, this.writeLocation);
      this.optional(n.elseLocation, this.writeLocation);
    },
    StatWhile: (n: AstStatWhile) => {
      this.node(n.condition);
      this.node(n.body);
      this.flag(n.hasDo);
      this.location(n.doLocation);
    },
    StatRepeat: (n: AstStatRepeat) => {
      this.node(n.body);
      this.node(n.condition);
    },
    StatBreak: () => {},
    StatContinue: () => {},
    StatReturn: (n: AstStatReturn) => this.nodes(n.list),
    StatExpr: (n: AstStatExpr) => this.node(n.expr),
    StatLocal: (n: AstStatLocal) => {
      this.list(n.vars, this.writeLocal);
      this.nodes(n.values);
      this.optional(n.equalsSignLocation, this.writeLocation);
      this.flag(n.isConst);
      this.flag(n.isExported);
      this.optional(n.keywordLocation, this.writeLocation);
    },
    StatFor: (n: AstStatFor) => {
      this.local(n.variable);
      this.node(n.from);
      this.node(n.to);
      this.node(n.step);
      this.node(n.body);
      this.flag(n.hasDo);
      this.location(n.doLocation);
    },
    StatForIn: (n: AstStatForIn) => {
      this.list(n.vars, this.writeLocal);
      this.nodes(n.values);
      this.node(n.body);
      this.flag(n.hasIn);
      this.location(n.inLocation);
      this.flag(n.hasDo);
      this.location(n.doLocation);
    },
    StatAssign: (n: AstStatAssign) => {
      this.nodes(n.vars);
      this.nodes(n.values);
    },
    StatCompoundAssign: (n: AstStatCompoundAssign) => {
      this.body.number(n.op);
      this.node(n.variable);
      this.node(n.value);
    },
    StatFunction: (n: AstStatFunction) => {
      this.node(n.name);
      this.node(n.func);
    },
    StatLocalFunction: (n: AstStatLocalFunction) => {
      this.local(n.name);
      this.node(n.func);
      this.flag(n.isConst);
    },
    StatTypeAlias: (n: AstStatTypeAlias) => {
      this.name(n.name);
      this.location(n.nameLocation);
      this.nodes(n.generics);
      this.nodes(n.genericPacks);
      this.node(n.type);
      this.flag(n.exported);
    },
    StatTypeFunction: (n: AstStatTypeFunction) => {
      this.name(n.name);
      this.location(n.nameLocation);
      this.node(n.body);
      this.flag(n.exported);
      this.flag(n.hasErrors);
    },
    StatDeclareGlobal: (n: AstStatDeclareGlobal) => {
      this.name(n.name);
      this.location(n.nameLocation);
      this.node(n.type);
    },
    StatDeclareFunction: (n: AstStatDeclareFunction) => {
      this.nodes(n.attributes);
      this.name(n.name);
      this.location(n.nameLocation);
      this.nodes(n.generics);
      this.nodes(n.genericPacks);
      this.typeList(n.params);
      this.list(n.paramNames, (value) => this.argumentName(value));
      this.flag(n.vararg);
      this.location(n.varargLocation);
      this.node(n.retTypes);
    },
    StatDeclareExternType: (n: AstStatDeclareExternType) => {
      this.name(n.name);
      this.optional(n.superName, this.writeName);
      this.list(n.props, (property) => {
        this.name(property.name);
        this.location(property.nameLocation);
        this.node(property.ty);
        this.flag(property.isMethod);
        this.location(property.location);
        this.body.number(property.access);
      });
      this.indexer(n.indexer);
    },
    StatError: (n: AstStatError) => {
      this.nodes(n.expressions);
      this.nodes(n.statements);
      this.body.number(n.messageIndex);
    },
    TypeReference: (n: AstTypeReference) => {
      this.optional(n.prefix, this.writeName);
      this.name(n.name);
      this.optional(n.prefixLocation, this.writeLocation);
      this.location(n.nameLocation);
      this.flag(n.hasParameterList);
      this.typesOrPacks(n.parameters);
    },
    TypeTable: (n: AstTypeTable) => {
      this.list(n.props, (property) => {
        this.characters(property.name);
        this.location(property.location);
        this.node(property.type);
        this.body.number(property.access);
        this.optional(property.accessLocation, this.writeLocation);
      });
      this.indexer(n.indexer);
    },
    TypeFunction: (n: AstTypeFunction) => {
      this.nodes(n.attributes);
      this.nodes(n.generics);
      this.nodes(n.genericPacks);
      this.typeList(n.argTypes);
      this.list(n.argNames, (value) => this.optional(value, (name) => this.argumentName(name)));
      this.node(n.returnTypes);
    },
    TypeTypeof: (n: AstTypeTypeof) => this.node(n.expr),
    TypeOptional: () => {},
    TypeUnion: (n: AstTypeUnion) => this.nodes(n.types),
    TypeIntersection: (n: AstTypeIntersection) => this.nodes(n.types),
    TypeError: (n: AstTypeError) => {
      this.nodes(n.types);
      this.flag(n.isMissing);
      this.body.number(n.messageIndex);
    },
    TypeSingletonBool: (n: AstTypeSingletonBool) => this.flag(n.value),
    TypeSingletonString: (n: AstTypeSingletonString) => this.characters(n.value),
    TypeGroup: (n: AstTypeGroup) => this.node(n.type),
    TypePackExplicit: (n: AstTypePackExplicit) => this.typeList(n.typeList),
    TypePackVariadic: (n: AstTypePackVariadic) => this.node(n.variadicType),
    TypePackGeneric: (n: AstTypePackGeneric) => this.name(n.genericName),
    Attr: (n: AstAttr) => {
      this.body.number(n.type);
      this.nodes(n.args);
      this.name(n.name);
    },
    GenericType: (n: AstGenericType) => {
      this.name(n.name);
      this.node(n.defaultValue);
    },
    GenericTypePack: (n: AstGenericTypePack) => {
      this.name(n.name);
      this.node(n.defaultValue);
    },
  };
}

export function encodeUnitAst(root: AstStatBlock, firstLine = 0, story: StoryStatements = new Map()): Uint8Array {
  return new UnitAstEncoder(firstLine, story).encode(root);
}
