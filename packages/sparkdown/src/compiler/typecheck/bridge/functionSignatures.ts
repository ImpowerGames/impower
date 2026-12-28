import type { SyntaxNodeLike } from "@impower/textmate-grammar-tree/src/tree/types/SyntaxNodeLike";
import {
  AstExprFunction,
  AstTypeFunction,
  AstTypePackExplicit,
  AstTypePackVariadic,
  AstTypeReference,
  AstTypeTypeof,
  visitAst,
  type AstNode,
  type AstType,
} from "../luau/Ast";
import { Location } from "../luau/Location";
import type { LineIndex } from "./luauReadTypes";
import { printAst } from "./printAst";
import { readLuauHeader } from "./readLuauAst";

export const SELF = "self";

const BUILTIN_TYPES: ReadonlySet<string> = new Set(["any", "boolean", "buffer", "never", "nil", "number", "string", "thread", "unknown"]);

const TYPE_NAMES = /TypeReference ([^\s\u0003]+)/g;

const UNWRITABLE: Readonly<Record<string, string>> = { "\0": "", "\u0001": "", "\u0002": "", "\r": "", "\n": "\u0003" };

export const shapeText = (text: string): string => text.replace(/[\0\u0001\u0002\r\n]/g, (character) => UNWRITABLE[character]!);

export interface FunctionSignature {
  type: AstTypeFunction;
  text: string;
}

function holdsTypeof(root: AstNode): boolean {
  let found = false;
  visitAst(root, {
    visit(node) {
      found ||= node instanceof AstTypeTypeof;
      return !found;
    },
  });
  return found;
}

export function signatureOf(written: AstExprFunction, takesSelf: boolean): FunctionSignature | undefined {
  const { begin } = written.location;
  const at = new Location(begin, begin);
  const any = (): AstType => new AstTypeReference(at, undefined, "any", undefined, at);
  const anyValues = () => new AstTypePackVariadic(at, any());
  const args = written.args.map(({ name, annotation }, i) => (i === 0 && !takesSelf && name === SELF ? undefined : annotation));
  if ([...args, written.varargAnnotation, written.returnAnnotation].every((annotation) => annotation === undefined)) return undefined;
  const types = [...(takesSelf ? [undefined] : []), ...args].map((annotation) => annotation ?? any());
  const tail = written.vararg ? { tailType: written.varargAnnotation ?? anyValues() } : {};
  const returns = written.returnAnnotation ?? new AstTypePackExplicit(at, { types: [], tailType: anyValues() });
  const type = new AstTypeFunction(at, [], written.generics, written.genericPacks, { types, ...tail }, types.map(() => undefined), returns);
  if (holdsTypeof(type)) return undefined;
  return { type, text: `function ${shapeText(printAst(type))}` };
}

export function readFunctionHeader(node: SyntaxNodeLike, text: string, index: LineIndex): AstExprFunction | undefined {
  const { expr, errors } = readLuauHeader(node, text, index);
  return errors.length === 0 && expr instanceof AstExprFunction ? expr : undefined;
}

export function readSignature(node: SyntaxNodeLike, takesSelf: boolean, text: string, index: LineIndex): FunctionSignature | undefined {
  const header = readFunctionHeader(node, text, index);
  return header && signatureOf(header, takesSelf);
}

export const namesOnlyBuiltinTypes = (signature: string): boolean => [...signature.matchAll(TYPE_NAMES)].every(([, name]) => BUILTIN_TYPES.has(name!));
