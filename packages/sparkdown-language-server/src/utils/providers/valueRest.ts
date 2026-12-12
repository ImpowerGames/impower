export interface ValueRest {
  rest: number;
  closed: boolean;
}

const VALUE_REST = /^[\p{L}\p{N}_@.-]*/u;

export const valueRestAfter = (lineAfter: string, mark: string | null, stops = ""): ValueRest => {
  const rest = VALUE_REST.exec(lineAfter)![0].length;
  const next = lineAfter.charAt(rest);
  return { rest, closed: !!mark && !!next && (next === mark || stops.includes(next)) };
};
