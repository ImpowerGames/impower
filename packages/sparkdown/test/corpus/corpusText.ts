import { readFileSync } from "node:fs";

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

const NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;

export const checkCorpusText = (text: string, where: string): void => {
  if (!text.isWellFormed()) {
    throw new Error(`${where} holds a lone UTF-16 surrogate, which UTF-8 cannot write.`);
  }
  if (text.startsWith(BYTE_ORDER_MARK)) {
    throw new Error(`${where} begins with a byte order mark, and a corpus file has none.`);
  }
  if (text.includes("\r")) {
    throw new Error(`${where} holds a carriage return, and its lines end with line feeds alone.`);
  }
};

export const readCorpusText = (file: string, where: string = file): string => {
  const bytes = readFileSync(file);
  let text: string;
  try {
    text = UTF8.decode(bytes);
  } catch {
    throw new Error(`${where} is not UTF-8 text.`);
  }
  checkCorpusText(text, where);
  return text;
};

export const firstMalformedString = (value: unknown): string | null => {
  if (typeof value === "string") {
    return value.isWellFormed() ? null : value;
  }
  if (value === null || typeof value !== "object") {
    return null;
  }
  for (const [key, entry] of Object.entries(value)) {
    const malformed = key.isWellFormed() ? firstMalformedString(entry) : key;
    if (malformed !== null) {
      return malformed;
    }
  }
  return null;
};

export const parseCorpusJson = (text: string, where: string): unknown => {
  const value: unknown = JSON.parse(text);
  if (firstMalformedString(value) !== null) {
    throw new Error(`${where} holds a string with a lone UTF-16 surrogate, which a case cannot carry.`);
  }
  const containers: (Set<string> | null)[] = [];
  let expectingKey = false;
  let index = 0;
  while (index < text.length) {
    const char = text[index]!;
    if (char === '"') {
      let end = index + 1;
      while (text[end] !== '"') {
        end += text[end] === "\\" ? 2 : 1;
      }
      const keys = containers.at(-1);
      if (keys && expectingKey) {
        const key = JSON.parse(text.slice(index, end + 1)) as string;
        if (keys.has(key)) {
          throw new Error(`${where} writes the key ${JSON.stringify(key)} twice in one object.`);
        }
        keys.add(key);
        expectingKey = false;
      }
      index = end + 1;
    } else if (char === "{") {
      containers.push(new Set());
      expectingKey = true;
      index += 1;
    } else if (char === "[") {
      containers.push(null);
      expectingKey = false;
      index += 1;
    } else if (char === "}" || char === "]") {
      containers.pop();
      expectingKey = false;
      index += 1;
    } else if (char === ",") {
      expectingKey = containers.at(-1) instanceof Set;
      index += 1;
    } else if (char === "-" || (char >= "0" && char <= "9")) {
      NUMBER.lastIndex = index;
      const numeral = NUMBER.exec(text)![0];
      if (Object.is(Number(numeral), -0)) {
        throw new Error(`${where} writes negative zero as the bare number ${numeral}, and a case writes it { "$number": "-0" }.`);
      }
      index += numeral.length;
    } else {
      index += 1;
    }
  }
  return value;
};
