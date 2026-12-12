export interface ValueRest {
  rest: number;
  closed: boolean;
}

const VALUE_REST = /^[\p{L}\p{N}_@.-]*/u;

export const valueRestAfter = (lineAfter: string, mark: string | null): ValueRest => {
  const rest = VALUE_REST.exec(lineAfter)![0].length;
  if (!mark) return { rest, closed: false };
  let marks = 0;
  for (let i = rest; i < lineAfter.length; i += 1) {
    if (lineAfter[i] === "\\") i += 1;
    else if (lineAfter[i] === mark) marks += 1;
  }
  return { rest, closed: marks % 2 === 1 };
};