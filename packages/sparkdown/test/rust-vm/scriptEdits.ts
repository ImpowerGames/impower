export interface ScriptEdit {
  readonly kind: string;
  readonly text: string;
}

const MULTIPLIER = 48271;

const MODULUS = 2147483647;

const RUN = 3;

const drawing = (seed: number): ((below: number) => number) => {
  let state = ((seed >>> 0) % (MODULUS - 1)) + 1;
  return (below) => {
    state = (state * MULTIPLIER) % MODULUS;
    return state % Math.max(1, below);
  };
};

const indentOf = (line: string): number => line.length - line.trimStart().length;

const isStatement = (line: string): boolean =>
  indentOf(line) > 0 && !/^\s*(end|else|elseif|until|then|branch|label|choose|local function|function|[*+|}\])])/.test(line) && !/(then|do|choose|\{|\(|=)\s*$/.test(line);

export const editsOf = (script: string, seed: number): ScriptEdit[] => {
  const draw = drawing(seed);
  const rows = script.split("\n");
  const statements = rows.flatMap((row, at) => (isStatement(row) ? [at] : []));
  const edits: ScriptEdit[] = [];
  const add = (kind: string, text: string | undefined) => {
    if (text !== undefined && text !== script) {
      edits.push({ kind, text });
    }
  };
  const replaced = (from: number, count: number, ...by: string[]) => [...rows.slice(0, from), ...by, ...rows.slice(from + count)].join("\n");
  if (statements.length > 0) {
    const pick = () => statements[draw(statements.length)]!;
    const padOf = (at: number) => " ".repeat(indentOf(rows[at]!));
    const above = pick();
    add("a line written above another", replaced(above, 0, `${padOf(above)}Inserted.`));
    add("a line taken away", replaced(pick(), 1));
    const twice = pick();
    add("a line written twice", replaced(twice, 0, rows[twice]!));
    const [first, last] = [pick(), pick()];
    add("lines written in two places", replaced(first, 0, `${padOf(first)}Here.`).replace(rows[last]!, `${padOf(last)}There.\n${rows[last]!}`));
    const swapped = statements.filter((at) => statements.includes(at + 1) && indentOf(rows[at]!) === indentOf(rows[at + 1]!));
    if (swapped.length > 0) {
      const at = swapped[draw(swapped.length)]!;
      add("two lines that changed places", replaced(at, 2, rows[at + 1]!, rows[at]!));
    }
    const runs = statements.filter((at) => Array.from({ length: RUN }, (_, more) => at + more).every((row) => statements.includes(row) && indentOf(rows[row]!) === indentOf(rows[at]!)));
    if (runs.length > 0) {
      const at = runs[draw(runs.length)]!;
      const pad = padOf(at);
      const moved = rows.slice(at, at + RUN);
      add("lines that moved to a new scene", `${replaced(at, RUN, `${pad}-> moved_lines`)}\nscene moved_lines\n${moved.map((row) => `  ${row.trimStart()}`).join("\n")}\nend\n`);
      add("lines put under a condition", replaced(at, RUN, `${pad}if true then`, ...moved.map((row) => `  ${row}`), `${pad}end`));
      add("lines put in a loop", replaced(at, RUN, `${pad}for wrapped = 1, 2 do`, ...moved.map((row) => `  ${row}`), `${pad}end`));
    }
  }
  const numbers = [...script.matchAll(/(?<![\w.])\d+(?![\w.])/g)];
  if (numbers.length > 0) {
    const number = numbers[draw(numbers.length)]!;
    add("another number", script.slice(0, number.index) + String(Number(number[0]) + 1) + script.slice(number.index + number[0].length));
  }
  const words = [...script.matchAll(/(?<=^\s+)[A-Z]\w*(?=[ .{])/gm)];
  if (words.length > 0) {
    const word = words[draw(words.length)]!;
    add("another word of a line", `${script.slice(0, word.index)}Edited ${script.slice(word.index)}`);
  }
  const headers = [...script.matchAll(/^( *(?:scene|branch|function|local function) +)(\w+)(\(?)/gm)];
  if (headers.length > 0) {
    const [, , name] = headers[draw(headers.length)]!;
    if (name !== "start") {
      add("a flow under another name", script.replace(new RegExp(`\\b${name}\\b`, "g"), `${name}_renamed`));
    }
    const taking = headers.filter((header) => header[3] === "(");
    if (taking.length > 0) {
      const header = taking[draw(taking.length)]!;
      const at = header.index + header[0].length;
      const separator = script[at] === ")" ? "" : ", ";
      add("one more parameter", `${script.slice(0, at)}added${separator}${script.slice(at)}`);
    }
  }
  const options = rows.flatMap((row, at) => (/^\s+[*+] /.test(row) ? [at] : []));
  if (options.length > 0) {
    const at = options[draw(options.length)]!;
    const pad = " ".repeat(indentOf(rows[at]!));
    const below = rows.slice(at + 1).findIndex((row) => row.trim() !== "" && indentOf(row) <= pad.length);
    add("another option above one", replaced(at, 0, `${pad}* [Another]`, `${pad}  Another taken.`));
    add("an option taken away", replaced(at, below < 0 ? 1 : below + 1));
    add("another word of an option", replaced(at, 1, rows[at]!.replace(/^(\s+[*+] \W*)(?=\w)/, "$1Edited ")));
  }
  const loops = [...script.matchAll(/^( *)(while .* do|for .* do)$/gm)];
  if (loops.length > 0) {
    const loop = loops[draw(loops.length)]!;
    add("another kind of loop", script.slice(0, loop.index) + `${loop[1]}for other_kind = 1, 2 do` + script.slice(loop.index + loop[0].length));
  }
  const conditions = [...script.matchAll(/^( *)if (.*) then$/gm)];
  if (conditions.length > 0) {
    const condition = conditions[draw(conditions.length)]!;
    add("another condition", `${script.slice(0, condition.index)}${condition[1]}if (${condition[2]}) or false then${script.slice(condition.index + condition[0].length)}`);
  }
  const blocks = rows.flatMap((row, at) => {
    const length = /^ +(if .* then|for .* do|do)$/.test(row) ? rows.slice(at + 1).findIndex((below) => below.trim() !== "" && indentOf(below) <= indentOf(row)) : -1;
    return length > 0 && rows[at + 1 + length]!.trim() === "end" ? [{ at, length }] : [];
  });
  if (blocks.length > 0) {
    const { at, length } = blocks[draw(blocks.length)]!;
    add("lines taken out of a block", replaced(at, length + 2, ...rows.slice(at + 1, at + 1 + length).map((row) => row.replace(/^ {2}/, ""))));
  }
  return edits;
};
