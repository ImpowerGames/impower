import { setStructField } from "../../program/StructDefinition";
import type { SyntaxNode, Tree } from "@lezer/common";
import { startsComment } from "./codeComments";
import { goesOnPastComment } from "./frontMatterSyntax";
import { topLevelNodes } from "./cstTraversal";
import { nodeNameSet } from "./ruleNames";

const VALID_FIELD_NAME_REGEX = /^[_\p{L}][_\p{L}0-9]*$/u;

const SCALAR_ASSIGN_OPERATOR = " = ";

const OBJECT_ASSIGN_OPERATOR = ": ";

const isValidFieldName = (str: string) => {
  return VALID_FIELD_NAME_REGEX.test(str);
};

const getType = (obj: any) => {
  const type = typeof obj;
  if (Array.isArray(obj)) {
    return "array";
  } else if (type == "string") {
    return "string";
  } else if (type == "boolean") {
    return "boolean";
  } else if (type == "number") {
    return "number";
  } else if (type == "undefined" || obj === null) {
    return "null";
  } else {
    return "object";
  }
};

const convertArray = (
  obj: any,
  lines: string[],
  indent: string,
  scalarAssignOperator: string,
  objectAssignOperator: string,
) => {
  if (obj.length === 0) {
    lines.push("- ");
  }
  for (let i = 0; i < obj.length; i++) {
    const val = obj[i];
    const recurse: string[] = [];
    convert(val, recurse, indent, scalarAssignOperator, objectAssignOperator);
    for (let j = 0; j < recurse.length; j++) {
      lines.push((j == 0 ? "- " : indent) + recurse[j]);
    }
  }
};

const convertObject = (
  obj: any,
  lines: string[],
  indent: string,
  scalarAssignOperator: string,
  objectAssignOperator: string,
) => {
  for (let k in obj) {
    const recurse: string[] = [];
    if (Object.hasOwn(obj, k)) {
      const val = obj[k];
      convert(val, recurse, indent, scalarAssignOperator, objectAssignOperator);
      const type = getType(val);
      const fieldName = isValidFieldName(k) ? k : wrapString(k);
      if (
        type == "string" ||
        type == "null" ||
        type == "number" ||
        type == "boolean"
      ) {
        lines.push(fieldName + scalarAssignOperator + recurse[0]);
      } else {
        lines.push(fieldName + objectAssignOperator);
        for (let i = 0; i < recurse.length; i++) {
          lines.push(indent + recurse[i]);
        }
      }
    }
  }
};

const wrapString = (str: string) => {
  const quote = str.includes('"') ? "`" : '"';
  return `${quote}${str}${quote}`;
};

const convertString = (obj: any, ret: string[]) => {
  ret.push(wrapString(obj));
};

const convert = (
  obj: any,
  lines: string[],
  indent: string,
  scalarAssignOperator: string,
  objectAssignOperator: string,
) => {
  const type = getType(obj);

  switch (type) {
    case "array":
      convertArray(
        obj,
        lines,
        indent,
        scalarAssignOperator,
        objectAssignOperator,
      );
      break;
    case "object":
      convertObject(
        obj,
        lines,
        indent,
        scalarAssignOperator,
        objectAssignOperator,
      );
      break;
    case "string":
      convertString(obj, lines);
      break;
    case "null":
      lines.push("null");
      break;
    case "number":
      lines.push(obj.toString());
      break;
    case "boolean":
      lines.push(obj ? "true" : "false");
      break;
  }
};

export const structStringify = (
  obj: any,
  lineSeparator = "\n",
  indent = "  ",
  scalarAssignOperator = SCALAR_ASSIGN_OPERATOR,
  objectAssignOperator = OBJECT_ASSIGN_OPERATOR,
): string => {
  const lines: string[] = [];
  convert(obj, lines, indent, scalarAssignOperator, objectAssignOperator);
  return lines.join(lineSeparator);
};

export const uuid = (
  size = 8,
  alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
) => {
  let id = "";
  let i = size;
  while (i--) {
    id += alphabet[(Math.random() * alphabet.length) | 0];
  }
  return id;
};

export const debugFileName = (uri: string): string | null =>
  uri.split("/").at(-1)?.split(".")[0] ?? null;

type Read = (from: number, to: number) => string;

const collect = (node: SyntaxNode, names: ReadonlySet<string>, found: SyntaxNode[] = []): SyntaxNode[] => {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (names.has(child.name)) {
      found.push(child);
    }
    if (child.name !== "FrontMatterString") {
      collect(child, names, found);
    }
  }
  return found;
};

const FIELD = new Set(["FrontMatterField"]);
const PARTS = new Set(["FrontMatterFieldKeyword", "FrontMatterString"]);

const ESCAPE_MARK = "EscapeMark";
const UNWRITTEN = nodeNameSet(["SparkdownBlockComment", "SparkdownInlineComment", "LuauBlockComment", "LuauLineComment", "LuauDocLineComment", ESCAPE_MARK]);

const valueText = (node: SyntaxNode, read: Read): string => {
  let text = "";
  let from = node.from;
  for (const unwritten of collect(node, UNWRITTEN)) {
    if (unwritten.name === ESCAPE_MARK && !startsComment(read(unwritten.to, unwritten.to + 2))) continue;
    text += read(from, unwritten.from);
    from = unwritten.to;
  }
  return text + read(from, node.to);
};

export const frontMatterFields = (tree: Tree, read: Read): Record<string, string[]> => {
  const fields: Record<string, string[]> = {};
  for (const node of topLevelNodes(tree)) {
    if (node.name !== "FrontMatter") {
      continue;
    }
    for (const field of collect(node, FIELD)) {
      let keyword: string | undefined;
      const lines: string[] = [];
      for (const part of collect(field, PARTS)) {
        if (part.name === "FrontMatterFieldKeyword") {
          keyword ??= read(part.from, part.to).trim().toLowerCase();
          continue;
        }
        const text = valueText(part, read);
        const last = lines.at(-1);
        if (last !== undefined && !last.endsWith("\n") && goesOnPastComment(part)) lines[lines.length - 1] = last.trimEnd() + text;
        else lines.push(text);
      }
      if (keyword) {
        setStructField(fields, keyword, lines.map((line) => line.trim()).filter(Boolean));
      }
    }
  }
  return fields;
};
