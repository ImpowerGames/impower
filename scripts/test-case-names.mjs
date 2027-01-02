import ts from "typescript";

const TEST_CALL = /^(?:describe|it|suite|test)$/;
const KEY = Symbol("key");
const VALUE = Symbol("value");

const rootCallee = (node) => {
  let callee = node;
  while (ts.isCallExpression(callee) || ts.isPropertyAccessExpression(callee)) callee = callee.expression;
  return ts.isIdentifier(callee) ? callee.text : "";
};

const isTestCall = (node) => ts.isCallExpression(node) && TEST_CALL.test(rootCallee(node.expression));

const isCasesOf = (node, method) => ts.isPropertyAccessExpression(node) && node.name.text === method && TEST_CALL.test(rootCallee(node));

const isEach = (node) => isCasesOf(node, "each");

const isFor = (node) => isCasesOf(node, "for");

const isTitle = (node) => isTestCall(node.parent) && !isEach(node.parent.expression) && !isFor(node.parent.expression) && node.parent.arguments[0] === node;

const isExpect = (node) =>
  (ts.isIdentifier(node) && node.text === "expect") ||
  (ts.isPropertyAccessExpression(node) && node.name.text === "soft" && ts.isIdentifier(node.expression) && node.expression.text === "expect");

const isExpectMessage = (node) => ts.isCallExpression(node.parent) && node.parent.arguments[1] === node && isExpect(node.parent.expression);

const isWrapper = (node) =>
  ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node);

const isJoin = (node) =>
  isWrapper(node) ||
  ts.isTemplateSpan(node) ||
  ts.isTemplateExpression(node) ||
  (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken);

function isWrittenInName(node) {
  let written = node;
  while (isJoin(written.parent)) written = written.parent;
  return isTitle(written) || isExpectMessage(written);
}

const identifiersIn = (scope) => {
  const found = [];
  const visit = (node) => {
    if (ts.isIdentifier(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(scope);
  return found;
};

function checkerOf(file) {
  const options = { allowJs: true, noLib: true, noResolve: true, target: ts.ScriptTarget.Latest };
  const host = {
    ...ts.createCompilerHost(options),
    getSourceFile: (name) => (name === file.fileName ? file : undefined),
    fileExists: (name) => name === file.fileName,
    getCurrentDirectory: () => "",
  };
  return ts.createProgram([file.fileName], options, host).getTypeChecker();
}

const symbolRead = (checker, node) => {
  if (ts.isShorthandPropertyAssignment(node.parent)) return checker.getShorthandAssignmentValueSymbol(node.parent);
  if (ts.isExportSpecifier(node.parent)) return checker.getExportSpecifierLocalTargetSymbol(node.parent);
  return checker.getSymbolAtLocation(node);
};

const readsByFile = new WeakMap();

function readsIn(file) {
  const known = readsByFile.get(file);
  if (known) return known;
  const checker = checkerOf(file);
  const bySymbol = new Map();
  for (const node of identifiersIn(file)) {
    const symbol = symbolRead(checker, node);
    if (symbol) bySymbol.set(symbol, [...(bySymbol.get(symbol) ?? []), node]);
  }
  const reads = (name) => bySymbol.get(checker.getSymbolAtLocation(name)).filter((node) => node !== name);
  readsByFile.set(file, reads);
  return reads;
}

const readsOf = (name) => readsIn(name.getSourceFile())(name);

function onlyNamesAt(reference, path) {
  const { parent } = reference;
  if (!ts.isPropertyAccessExpression(parent) || typeof path[0] !== "string") return onlyNamesFrom(reference, path);
  return parent.name.text !== path[0] || onlyNamesAt(parent, path.slice(1));
}

function onlyNamesThrough(binding, path) {
  if (ts.isIdentifier(binding)) return readsOf(binding).every((reference) => onlyNamesAt(reference, path));
  const [step, ...rest] = path;
  if (ts.isArrayBindingPattern(binding) ? typeof step !== "number" : typeof step !== "string") return false;
  if (binding.elements.some(({ propertyName }) => propertyName && ts.isComputedPropertyName(propertyName))) return false;
  const named = binding.elements.find((element, index) =>
    ts.isArrayBindingPattern(binding) ? index === step : !element.dotDotDotToken && (element.propertyName ?? element.name).text === step,
  );
  const bound = named ?? binding.elements.find((element) => element.dotDotDotToken);
  if (!bound || ts.isOmittedExpression(bound)) return true;
  return !bound.dotDotDotToken && onlyNamesThrough(bound.name, rest);
}

const readsArguments = (run) => ts.isFunctionExpression(run) && identifiersIn(run).some(({ text }) => text === "arguments");

function onlyNamesInCases(call, each, path) {
  const run = call.parent.arguments.find((argument) => ts.isArrowFunction(argument) || ts.isFunctionExpression(argument));
  if (!run || readsArguments(run) || (isEach(each) && path[0] === VALUE)) return false;
  const [at, rest] = isEach(each) && typeof path[0] === "number" ? [path[0], path.slice(1)] : [0, path];
  const parameter = run.parameters[at];
  if (parameter) return !parameter.dotDotDotToken && onlyNamesThrough(parameter.name, rest);
  return !run.parameters.at(-1)?.dotDotDotToken;
}

const ROW_METHOD = /^(?:filter|flatMap|forEach|map)$/;

const rowMethod = (call) =>
  ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) && ROW_METHOD.test(call.expression.name.text)
    ? call.expression.name.text
    : undefined;

const isSynchronous = (run) => !run.asteriskToken && !run.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.AsyncKeyword);

function onlyNamesInRows(call, path) {
  const [run] = call.arguments;
  if (!run || !(ts.isArrowFunction(run) || ts.isFunctionExpression(run)) || !isSynchronous(run) || readsArguments(run)) return false;
  const [row, , rows] = run.parameters;
  if (rows || run.parameters.some(({ dotDotDotToken }) => dotDotDotToken)) return false;
  if (row && !onlyNamesThrough(row.name, path)) return false;
  return rowMethod(call) !== "filter" || onlyNamesFrom(call, [VALUE, ...path]);
}

function functionReturning(node) {
  const { parent } = node;
  if (ts.isArrowFunction(parent) && parent.body === node) return parent;
  return ts.isReturnStatement(parent) ? ts.findAncestor(parent, ts.isFunctionLike) : undefined;
}

function onlyNamesReturned(run, path) {
  const call = run.parent;
  const method = rowMethod(call);
  if (!method || call.arguments[0] !== run || !isSynchronous(run)) return false;
  if (method === "forEach") return true;
  if (method === "filter") return false;
  const isSpread = method === "flatMap" && (typeof path[0] === "number" || path[0] === VALUE);
  return onlyNamesFrom(call, [VALUE, ...(isSpread ? path.slice(1) : path)]);
}

const objectMethod = (node) =>
  ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "Object"
    ? node.expression.name.text
    : undefined;

function pathThroughObject(method, [step, ...rest]) {
  if (method === "keys" && step === KEY) return [VALUE];
  if (method === "values" && typeof step === "string") return [VALUE, ...rest];
  if (method !== "entries" || (step !== KEY && typeof step !== "string")) return undefined;
  return step === KEY ? [VALUE, 0] : [VALUE, 1, ...rest];
}

const isPrivateConstant = (declaration) =>
  ts.isVariableDeclarationList(declaration.parent) &&
  (declaration.parent.flags & ts.NodeFlags.Const) !== 0 &&
  ts.isVariableStatement(declaration.parent.parent) &&
  !declaration.parent.parent.modifiers?.length;

function onlyNamesFrom(node, path) {
  if (path.length === 0 && isWrittenInName(node)) return true;
  const { parent } = node;
  if (isWrapper(parent)) return onlyNamesFrom(parent, path);
  if (ts.isArrayLiteralExpression(parent)) {
    const at = parent.elements.indexOf(node);
    return !parent.elements.slice(0, at).some(ts.isSpreadElement) && onlyNamesFrom(parent, [at, ...path]);
  }
  if (ts.isPropertyAssignment(parent)) {
    if (parent.name === node) return onlyNamesFrom(parent.parent, [KEY]);
    return !ts.isComputedPropertyName(parent.name) && onlyNamesFrom(parent.parent, [parent.name.text, ...path]);
  }
  if (ts.isShorthandPropertyAssignment(parent)) return onlyNamesFrom(parent.parent, [node.text, ...path]);
  if (ts.isVariableDeclaration(parent)) {
    if (!ts.isIdentifier(parent.name) || !isPrivateConstant(parent)) return false;
    const reads = readsOf(parent.name);
    return reads.length > 0 && reads.every((read) => onlyNamesFrom(read, path));
  }
  const run = functionReturning(node);
  if (run) return onlyNamesReturned(run, path);
  const [row, ...rest] = path;
  const isRow = typeof row === "number" || row === VALUE;
  if (ts.isForOfStatement(parent) && parent.expression === node && isRow) {
    return ts.isVariableDeclarationList(parent.initializer) && onlyNamesThrough(parent.initializer.declarations[0].name, rest);
  }
  if (ts.isPropertyAccessExpression(parent) && parent.parent.expression === parent && rowMethod(parent.parent)) {
    return isRow && onlyNamesInRows(parent.parent, rest);
  }
  if (!ts.isCallExpression(parent) || parent.arguments[0] !== node) return false;
  if (isEach(parent.expression) || isFor(parent.expression)) return isRow && ts.isCallExpression(parent.parent) && onlyNamesInCases(parent, parent.expression, rest);
  const through = pathThroughObject(objectMethod(parent), path);
  return through !== undefined && onlyNamesFrom(parent, through);
}

export const namesCase = (node) => onlyNamesFrom(node, []);
