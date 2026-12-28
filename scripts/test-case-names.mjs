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

const isEach = (node) => ts.isPropertyAccessExpression(node) && node.name.text === "each" && TEST_CALL.test(rootCallee(node));

const isTitle = (node) => isTestCall(node.parent) && !isEach(node.parent.expression) && node.parent.arguments[0] === node;

const isExpectMessage = (node) =>
  ts.isCallExpression(node.parent) &&
  node.parent.arguments[1] === node &&
  ts.isIdentifier(node.parent.expression) &&
  node.parent.expression.text === "expect";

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

const isPropertyName = (node) =>
  (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) ||
  (ts.isPropertyAssignment(node.parent) && node.parent.name === node) ||
  (ts.isBindingElement(node.parent) && node.parent.propertyName === node);

function referencesTo(name, scope) {
  const found = [];
  const visit = (node) => {
    if (ts.isIdentifier(node) && node.text === name.text && node !== name && !isPropertyName(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(scope);
  return found;
}

function onlyNamesAt(reference, path) {
  if (path.length === 0) return isWrittenInName(reference);
  const { parent } = reference;
  if (!ts.isPropertyAccessExpression(parent) || typeof path[0] !== "string") return false;
  return parent.name.text !== path[0] || onlyNamesAt(parent, path.slice(1));
}

function onlyNamesThrough(binding, path, scope) {
  if (ts.isIdentifier(binding)) return referencesTo(binding, scope).every((reference) => onlyNamesAt(reference, path));
  const [step, ...rest] = path;
  if (ts.isArrayBindingPattern(binding) ? typeof step !== "number" : typeof step !== "string") return false;
  const named = binding.elements.find((element, index) =>
    ts.isArrayBindingPattern(binding) ? index === step : !element.dotDotDotToken && (element.propertyName ?? element.name).text === step,
  );
  const bound = named ?? binding.elements.find((element) => element.dotDotDotToken);
  if (!bound || ts.isOmittedExpression(bound)) return true;
  return !bound.dotDotDotToken && onlyNamesThrough(bound.name, rest, scope);
}

function onlyNamesInCases(each, path) {
  const run = each.parent.arguments.find((argument) => ts.isArrowFunction(argument) || ts.isFunctionExpression(argument));
  if (!run) return false;
  const [at, rest] = typeof path[0] === "number" ? [path[0], path.slice(1)] : [0, path];
  const parameter = run.parameters[at];
  if (parameter) return !parameter.dotDotDotToken && onlyNamesThrough(parameter.name, rest, run);
  return !run.parameters.at(-1)?.dotDotDotToken;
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
  if (ts.isVariableDeclaration(parent)) {
    if (!ts.isIdentifier(parent.name) || !isPrivateConstant(parent)) return false;
    const references = referencesTo(parent.name, parent.getSourceFile());
    return references.length > 0 && references.every((reference) => onlyNamesFrom(reference, path));
  }
  const [row, ...rest] = path;
  const isRow = typeof row === "number" || row === VALUE;
  if (ts.isForOfStatement(parent) && parent.expression === node && isRow) {
    return ts.isVariableDeclarationList(parent.initializer) && onlyNamesThrough(parent.initializer.declarations[0].name, rest, parent.statement);
  }
  if (!ts.isCallExpression(parent) || parent.arguments[0] !== node) return false;
  if (isEach(parent.expression)) return isRow && ts.isCallExpression(parent.parent) && onlyNamesInCases(parent, rest);
  const through = pathThroughObject(objectMethod(parent), path);
  return through !== undefined && onlyNamesFrom(parent, through);
}

export const namesCase = (node) => isWrittenInName(node) || onlyNamesFrom(node, []);
