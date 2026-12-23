import {
  functionOfBody,
  functionShapeOf,
  type BodyShape,
  type StatementShape,
} from "../compiler/lower/memo/statementShape";
import type { ParsedObject } from "../inkjs/compiler/Parser/ParsedHierarchy/Object";

export const bodyOfFunction = (shape: StatementShape, flow: ParsedObject): BodyShape | undefined =>
  shape.bodies.find((body) => functionOfBody.get(body) === flow);

export const functionPartOf = (
  shape: StatementShape,
  flow: ParsedObject,
): StatementShape => {
  const { body, from } = functionShapeOf.get(flow)!;
  const later = shape.bodies.map((other) => other.headStart).filter((at) => at > from);
  return { ...shape, from, to: Math.min(shape.to, ...later), bodies: [body] };
};

export const writerOf = (
  shape: StatementShape,
  flow: ParsedObject,
): StatementShape | undefined => {
  for (const body of shape.bodies) {
    for (const statement of body.statements) {
      if (bodyOfFunction(statement, flow)) {
        return statement;
      }
      const writer = writerOf(statement, flow);
      if (writer) {
        return writer;
      }
    }
  }
  return undefined;
};
