import type ts from "typescript";

export interface Reading {
  text: string;
  at: number[];
}

const ESCAPE = /\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(\r\n|[\s\S]))/y;

const ESCAPED: Readonly<Record<string, string>> = {
  n: "\n",
  r: "\r",
  t: "\t",
  b: "\b",
  f: "\f",
  v: "\v",
  0: "\0",
  "\n": "",
  "\r\n": "",
};

function readLiteral(source: string, from: number, to: number, raw: boolean, into: Reading): void {
  let i = from;
  while (i < to) {
    ESCAPE.lastIndex = i;
    const escape = raw ? null : ESCAPE.exec(source);
    const code = escape?.[1] ?? escape?.[2] ?? escape?.[3];
    const value = !escape
      ? source[i]!
      : code !== undefined
        ? String.fromCodePoint(Number.parseInt(code, 16))
        : (ESCAPED[escape[4]!] ?? escape[4]!);
    for (const unit of value.split("")) {
      into.text += unit;
      into.at.push(i);
    }
    i += escape ? escape[0].length : 1;
  }
}

const INTERPOLATION_READINGS = [" ", "x"];

function templateReadings(typescript: typeof ts, node: ts.TemplateLiteral, source: string): Reading[] {
  const raw = typescript.isTaggedTemplateExpression(node.parent) && /\braw$/.test(node.parent.tag.getText());
  if (typescript.isNoSubstitutionTemplateLiteral(node)) {
    const reading: Reading = { text: "", at: [] };
    readLiteral(source, node.getStart() + 1, node.end - 1, raw, reading);
    return [reading];
  }
  return INTERPOLATION_READINGS.map((filler) => {
    const reading: Reading = { text: "", at: [] };
    readLiteral(source, node.head.getStart() + 1, node.head.end - 2, raw, reading);
    for (const { literal } of node.templateSpans) {
      reading.text += filler;
      reading.at.push(literal.getStart());
      const closing = typescript.isTemplateTail(literal) ? 1 : 2;
      readLiteral(source, literal.getStart() + 1, literal.end - closing, raw, reading);
    }
    return reading;
  });
}

export function scriptReadings(source: string, typescript: typeof ts, fileName: string): Reading[][] {
  const file = typescript.createSourceFile(fileName, source, typescript.ScriptTarget.Latest, true);
  const literals: Reading[][] = [];
  const visit = (node: ts.Node) => {
    if (typescript.isNoSubstitutionTemplateLiteral(node) || typescript.isTemplateExpression(node)) {
      literals.push(templateReadings(typescript, node, source));
    } else if (typescript.isStringLiteral(node)) {
      const reading: Reading = { text: "", at: [] };
      readLiteral(source, node.getStart() + 1, node.end - 1, false, reading);
      literals.push([reading]);
    }
    typescript.forEachChild(node, visit);
  };
  visit(file);
  return literals;
}

const JSON_STRING = /"(?:[^"\\\n]|\\.)*"/g;

export function jsonReadings(source: string): Reading[][] {
  return [...source.matchAll(JSON_STRING)].map((match) => {
    const reading: Reading = { text: "", at: [] };
    readLiteral(source, match.index + 1, match.index + match[0].length - 1, false, reading);
    return [reading];
  });
}
