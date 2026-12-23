export interface LuauToken {
  text: string;
  from: number;
  to: number;
  kind: "word" | "number" | "value" | "symbol" | "type" | "alternator";
  lineBreak: boolean;
}

export type LuauCodeKind = "code" | "marked" | "function" | "story" | "group" | "method" | "header" | "parameters";

type BlockOwner = "file" | "function" | "if" | "loop" | "repeat" | "do";

export interface LuauBlock {
  kind: "block";
  owner: BlockOwner;
  asValue: boolean;
  branch: "then" | "else";
  hasValue: boolean;
  last: boolean;
  closed: boolean;
  nextBranch: "else" | "elseif" | undefined;
}

type Frame =
  | LuauBlock
  | { kind: "header"; block: LuauBlock; phase: "condition" | "names" | "bounds" | "iterator"; commas: number }
  | { kind: "signature"; asValue: boolean; parameters: boolean }
  | { kind: "group"; closer: string }
  | { kind: "ifExpression"; phase: "condition" | "then" | "else" }
  | { kind: "alternator" };

type Slot =
  | "statement"
  | "last"
  | "operand"
  | "beforeArms"
  | "returnValue"
  | "operator"
  | "localName"
  | "nextLocalName"
  | "afterLocalName"
  | "loopName"
  | "afterLoopName"
  | "functionName"
  | "parameters"
  | "member"
  | "type"
  | "divert";

const ASSIGNMENT = new Set(["=", "+=", "-=", "*=", "/=", "//=", "%=", "^=", "..="]);
const STATEMENT_WORDS = new Set(["local", "for", "while", "repeat", "return", "break"]);
const CLOSING_WORDS = new Set(["end", "until", "else", "elseif", "then", "do"]);
const DECLARATION_MODIFIERS = new Set(["local", "const", "store"]);
const ALTERNATOR_VALUE_HEADS = new Set(["match", "plural"]);
const ALTERNATOR_HEADS = new Set([...ALTERNATOR_VALUE_HEADS, "queue", "cycle", "chain", "shuffle"]);
const CLOSER_OF: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

const isBlock = (frame: Frame): frame is LuauBlock => frame.kind === "block";

const beginsNewLineStatement = (token: LuauToken) =>
  token.lineBreak && (STATEMENT_WORDS.has(token.text) || CLOSING_WORDS.has(token.text));

const newBlock = (owner: BlockOwner, asValue = false): LuauBlock => ({
  kind: "block",
  owner,
  asValue,
  branch: "then",
  hasValue: false,
  last: false,
  closed: false,
  nextBranch: undefined,
});

export class LuauStatementReader {
  slot: Slot = "statement";
  alternatorHead: { takesValue: boolean; asStatement: boolean } | undefined;

  private frames: Frame[] = [newBlock("file")];

  constructor(private readonly kind: LuauCodeKind) {
    if (kind === "group") {
      this.frames.push({ kind: "group", closer: "" });
      this.slot = "operand";
    } else if (kind === "parameters") {
      this.frames.push({ kind: "group", closer: "" });
      this.slot = "parameters";
    } else if (kind === "method") {
      this.frames.push({ kind: "signature", asValue: false, parameters: false });
      this.slot = "functionName";
    }
  }

  get top(): Frame {
    return this.frames.at(-1)!;
  }

  get block(): LuauBlock {
    return this.frames.findLast(isBlock)!;
  }

  get blocks(): LuauBlock[] {
    return this.frames.filter(isBlock).reverse();
  }

  private get expectsOperand(): boolean {
    return this.slot === "operand" || this.slot === "returnValue";
  }

  private readAlternatorHead(text: string): void {
    this.alternatorHead = { takesValue: ALTERNATOR_VALUE_HEADS.has(text), asStatement: !this.expectsOperand };
  }

  closeFinishedIfExpressions(): void {
    if (this.slot !== "operator") return;
    while (this.top.kind === "ifExpression" && this.top.phase === "else") this.frames.pop();
  }

  read(token: LuauToken, next: LuauToken | undefined): void {
    this.alternatorHead = undefined;
    if (this.readSignature(token)) return;
    switch (token.kind) {
      case "type":
        break;
      case "alternator":
        this.readAlternatorHead(token.text);
        this.frames.push({ kind: "alternator" });
        this.slot = ALTERNATOR_VALUE_HEADS.has(token.text) ? "operand" : "beforeArms";
        break;
      case "word":
        this.readWord(token, next);
        break;
      case "symbol":
        this.readSymbol(token);
        break;
      default:
        if (this.slot !== "operator") this.readOperand(token);
    }
  }

  private readSignature(token: LuauToken): boolean {
    const signature = this.top;
    if (signature.kind !== "signature") return false;
    if (token.text === ")" && signature.parameters) {
      this.frames.pop();
      this.startBody(signature);
      return true;
    }
    if (token.text === "(") {
      signature.parameters = true;
      this.slot = "parameters";
      return true;
    }
    if (!beginsNewLineStatement(token)) return true;
    this.leaveExpression();
    return false;
  }

  private readWord(token: LuauToken, next: LuauToken | undefined): void {
    const { text } = token;
    if (this.slot === "member" && !beginsNewLineStatement(token)) {
      this.slot = "operator";
      return;
    }
    this.closeFinishedIfExpressions();
    const startsStatement =
      this.slot === "statement" ||
      this.slot === "last" ||
      ((this.slot === "operator" || this.slot === "afterLocalName") && (this.top.kind === "block" || token.lineBreak));
    const { expectsOperand } = this;
    const beforeName = !next || (next.kind === "word" && !next.lineBreak);

    if (DECLARATION_MODIFIERS.has(text) && (text === "local" || (startsStatement && beforeName))) {
      this.startStatement("localName");
      return;
    }
    switch (text) {
      case "function":
        this.openFunction(!startsStatement && this.slot !== "localName");
        return;
      case "end":
        this.closeWithEnd();
        return;
      case "until":
        this.closeWithUntil();
        return;
      case "else":
      case "elseif":
        this.openBranch(text);
        return;
      case "then":
        this.readThen();
        return;
      case "do":
        this.readDo();
        return;
      case "if":
        if (expectsOperand || (this.top.kind === "group" && !token.lineBreak)) {
          this.frames.push({ kind: "ifExpression", phase: "condition" });
          this.slot = "operand";
        } else {
          this.openHeader("if", "condition");
        }
        return;
      case "while":
        this.openHeader("loop", "condition");
        return;
      case "for":
        this.openHeader("loop", "names");
        return;
      case "match":
        if (this.kind !== "header" || !startsStatement) break;
        this.openHeader("loop", "condition");
        return;
      case "case":
        if (this.kind !== "header" || !startsStatement) break;
        this.frames.length = 1;
        this.block.hasValue = true;
        this.slot = "operand";
        return;
      case "repeat":
        this.startStatement("statement");
        this.frames.push(newBlock("repeat"));
        return;
      case "return":
        this.startStatement("returnValue");
        this.block.hasValue = true;
        this.block.last = true;
        return;
      case "break":
        this.startStatement("last");
        this.block.last = true;
        return;
      case "and":
      case "or":
        this.readOperator();
        return;
    }
    if (text === "in" && this.top.kind === "header" && this.top.phase === "names") {
      this.top.phase = "iterator";
      this.slot = "operand";
    } else if (text === "continue" && startsStatement && (!next || next.kind === "word" || next.text === ";")) {
      this.startStatement("last");
      this.block.last = true;
    } else if (text === "case" && this.top.kind === "alternator") {
      this.slot = "operand";
    } else if (expectsOperand && (text === "not" || (text === "new" && beforeName))) {
      this.slot = "operand";
    } else {
      if (ALTERNATOR_HEADS.has(text) && (expectsOperand || startsStatement)) this.readAlternatorHead(text);
      this.readOperand(token);
    }
  }

  private readSymbol(token: LuauToken): void {
    const { text } = token;
    const closer = CLOSER_OF[text];
    if (closer) this.openGroup(closer, token);
    else if (text === ")" || text === "]" || text === "}") this.closeGroup(text);
    else if (text === ",") this.readComma();
    else if (text === ";") this.readSemicolon();
    else if (text === "." || text === ":") this.slot = "member";
    else if (text === "::") this.slot = "type";
    else if (text === "->") this.slot = "divert";
    else if (text === "...") this.readOperand(token);
    else if (text === "&") this.readStatementMark();
    else if (ASSIGNMENT.has(text)) this.readAssignment();
    else this.readOperator();
  }

  private readOperand(token: LuauToken): void {
    this.closeFinishedIfExpressions();
    switch (this.slot) {
      case "statement":
      case "last":
      case "afterLocalName":
        this.startStatement("operator");
        break;
      case "operand":
      case "returnValue":
      case "member":
      case "type":
      case "divert":
        this.slot = "operator";
        break;
      case "operator":
        if (this.top.kind === "block" || (token.lineBreak && this.top.kind !== "group")) this.startStatement("operator");
        break;
      case "localName":
      case "nextLocalName":
        this.slot = "afterLocalName";
        break;
      case "loopName":
        this.slot = "afterLoopName";
        break;
      case "afterLoopName":
        if (token.lineBreak) this.startStatement("operator");
        break;
    }
  }

  private readOperator(): void {
    this.closeFinishedIfExpressions();
    if (this.top.kind === "block") this.top.hasValue = true;
    this.slot = "operand";
  }

  private readAssignment(): void {
    this.closeFinishedIfExpressions();
    if (this.top.kind === "header" && this.top.phase === "names") this.top.phase = "bounds";
    this.readOperator();
  }

  private readComma(): void {
    while (this.top.kind === "ifExpression") this.frames.pop();
    const top = this.top;
    if (this.slot === "afterLocalName" || this.slot === "localName") {
      this.slot = "nextLocalName";
    } else if (this.kind === "parameters" && this.frames.length === 2) {
      this.slot = "parameters";
    } else if (top.kind === "header" && top.phase === "names") {
      this.slot = "loopName";
    } else {
      if (top.kind === "header") top.commas += 1;
      this.slot = "operand";
    }
  }

  private readSemicolon(): void {
    while (this.top.kind === "ifExpression") this.frames.pop();
    if (this.top.kind === "group") {
      this.slot = "operand";
      return;
    }
    this.leaveExpression();
    this.slot = this.block.last ? "last" : "statement";
  }

  private readStatementMark(): void {
    this.closeFinishedIfExpressions();
    if (this.top.kind === "block") this.slot = "statement";
  }

  private readThen(): void {
    const owner = this.frames.findLast(
      (frame) => frame.kind === "block" || frame.kind === "header" || (frame.kind === "ifExpression" && frame.phase === "condition"),
    )!;
    if (owner.kind === "ifExpression") {
      this.frames.length = this.frames.indexOf(owner) + 1;
      owner.phase = "then";
      this.slot = "operand";
    } else if (owner.kind === "header" && owner.block.owner === "if") {
      this.leaveExpression();
    } else {
      this.startStatement("statement");
    }
  }

  private readDo(): void {
    const owner = this.frames.findLast((frame) => frame.kind === "block" || frame.kind === "header")!;
    if (owner.kind === "header" && owner.block.owner === "loop") {
      this.leaveExpression();
      return;
    }
    this.startStatement("statement");
    this.frames.push(newBlock("do"));
  }

  private openGroup(closer: string, token: LuauToken): void {
    if (this.slot === "statement" || this.slot === "last" || this.slot === "afterLocalName") this.readOperand(token);
    this.closeFinishedIfExpressions();
    this.frames.push({ kind: "group", closer });
    this.slot = "operand";
  }

  private closeGroup(closer: string): void {
    const opener = this.frames.findLastIndex((frame) => frame.kind === "group" && frame.closer === closer);
    if (opener >= 0) this.frames.length = opener;
    this.slot = "operator";
  }

  private openHeader(owner: BlockOwner, phase: "condition" | "names"): void {
    this.startStatement(phase === "names" ? "loopName" : "operand");
    this.frames.push({ kind: "header", block: newBlock(owner), phase, commas: 0 });
  }

  private openFunction(asValue: boolean): void {
    if (!asValue) this.startStatement("functionName");
    this.frames.push({ kind: "signature", asValue, parameters: false });
    this.slot = "functionName";
  }

  private openBranch(keyword: "else" | "elseif"): void {
    const owner = this.frames.findLast((frame) => frame.kind === "ifExpression" || frame.kind === "block")!;
    if (owner.kind === "ifExpression") {
      this.frames.length = this.frames.indexOf(owner) + 1;
      owner.phase = keyword === "else" ? "else" : "condition";
      this.slot = "operand";
      return;
    }
    this.startStatement("statement");
    const depth = this.frames.findLastIndex(
      (frame) => frame.kind === "block" && (frame.owner === "if" || frame.owner === "function" || frame.owner === "file"),
    );
    const block = this.frames[depth] as LuauBlock;
    if (block.owner !== "if") {
      if (keyword === "elseif") this.openHeader("if", "condition");
      return;
    }
    this.frames.length = depth + 1;
    block.nextBranch ??= keyword;
    block.hasValue = false;
    block.last = false;
    if (keyword === "else") {
      block.branch = "else";
      return;
    }
    this.frames[depth] = { kind: "header", block, phase: "condition", commas: 0 };
    this.slot = "operand";
  }

  private closeWithEnd(): void {
    const alternator = this.frames.findLastIndex((frame) => frame.kind === "alternator" || frame.kind === "block");
    if (this.frames[alternator]?.kind === "alternator") {
      this.frames.length = alternator;
      this.slot = "operator";
      return;
    }
    this.leaveExpression();
    while (this.block.owner === "repeat") {
      this.frames.pop();
      this.leaveExpression();
    }
    const { block } = this;
    if (block.owner === "file") {
      this.slot = "statement";
      return;
    }
    block.closed = true;
    this.frames.pop();
    this.slot = block.asValue ? "operator" : "statement";
  }

  private closeWithUntil(): void {
    this.leaveExpression();
    const depth = this.frames.findLastIndex(
      (frame) => frame.kind === "block" && (frame.owner === "repeat" || frame.owner === "function"),
    );
    const repeat = this.frames[depth];
    if (repeat?.kind === "block" && repeat.owner === "repeat") {
      repeat.closed = true;
      this.frames.length = depth;
    }
    this.block.hasValue = true;
    this.block.last = false;
    this.slot = "operand";
  }

  private startStatement(slot: Slot): void {
    this.leaveExpression();
    this.block.hasValue = false;
    this.block.last = false;
    this.slot = slot;
  }

  private leaveExpression(): void {
    while (this.top.kind !== "block") {
      const frame = this.frames.pop()!;
      if (frame.kind === "header" || frame.kind === "signature") {
        this.startBody(frame);
        return;
      }
    }
  }

  private startBody(owner: Extract<Frame, { kind: "header" | "signature" }>): void {
    const block = owner.kind === "header" ? owner.block : newBlock("function", owner.asValue);
    block.branch = "then";
    block.hasValue = false;
    block.last = false;
    this.frames.push(block);
    this.slot = "statement";
  }
}
