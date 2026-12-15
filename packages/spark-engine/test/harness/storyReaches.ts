import ts from "typescript";

const STORY_MEMBERS = ["story", "programStory"];

export const storyReachesIn = (text: string, methods: readonly string[]): string[] => {
  const file = ts.createSourceFile("Game.ts", text, ts.ScriptTarget.Latest, true);
  const reached: string[] = [];
  const holders = (body: ts.Node): Set<string> => {
    const names = new Set(["this", "this._vm", "this.vm"]);
    const collect = (node: ts.Node) => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer &&
        names.has(node.initializer.getText())
      ) {
        names.add(node.name.text);
        names.add(`${node.name.text}._vm`);
        names.add(`${node.name.text}.vm`);
      }
      ts.forEachChild(node, collect);
    };
    collect(body);
    return names;
  };
  const visit = (node: ts.Node, method: string, held: Set<string>) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      STORY_MEMBERS.includes(node.name.text) &&
      held.has(node.expression.getText())
    ) {
      reached.push(`${method}: ${node.getText()}`);
    }
    if (
      ts.isElementAccessExpression(node) &&
      ts.isStringLiteralLike(node.argumentExpression) &&
      STORY_MEMBERS.includes(node.argumentExpression.text) &&
      held.has(node.expression.getText())
    ) {
      reached.push(`${method}: ${node.getText()}`);
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      node.initializer &&
      held.has(node.initializer.getText())
    ) {
      for (const element of node.name.elements) {
        const property = element.propertyName ?? element.name;
        if (ts.isIdentifier(property) && STORY_MEMBERS.includes(property.text)) {
          reached.push(`${method}: ${node.getText()}`);
        }
      }
    }
    if (ts.isIdentifier(node) && node.text === "ProgramStory") {
      reached.push(`${method}: ProgramStory`);
    }
    ts.forEachChild(node, (child) => visit(child, method, held));
  };
  const walk = (node: ts.Node) => {
    if (
      (ts.isMethodDeclaration(node) || ts.isPropertyDeclaration(node)) &&
      ts.isIdentifier(node.name) &&
      methods.includes(node.name.text)
    ) {
      visit(node, node.name.text, holders(node));
    }
    ts.forEachChild(node, walk);
  };
  walk(file);
  return reached;
};
