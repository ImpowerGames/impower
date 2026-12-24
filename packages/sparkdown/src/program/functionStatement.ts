import {
  functionOfBody,
  functionShapeOf,
  type StatementShape,
} from "../compiler/lower/memo/statementShape";
import type { ParsedObject } from "../inkjs/compiler/Parser/ParsedHierarchy/Object";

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
  if (shape.bodies.some((body) => functionOfBody.get(body) === flow)) {
    return shape;
  }
  for (const body of shape.bodies) {
    for (const statement of body.statements) {
      const writer = writerOf(statement, flow);
      if (writer) {
        return writer;
      }
    }
  }
  return undefined;
};
