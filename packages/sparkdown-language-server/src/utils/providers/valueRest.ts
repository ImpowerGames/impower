export interface ValueRest {
  rest: number;
  closed: boolean;
}

const VALUE_REST = /^[\p{L}\p{N}_@.-]*/u;

export const valueRestAfter = (lineAfter: string, mark: string | null): ValueRest => {
  const rest = VALUE_REST.exec(lineAfter)![0].length;
  return { rest, closed: !!mark && lineAfter.includes(mark, rest) };
};
