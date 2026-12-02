export type StyleSubjectCombinator = ">" | " " | "+" | "~";

export interface StyleSubject {
  compounds: string[][];
  combinators: StyleSubjectCombinator[];
}

export interface StyleSubjectTree<N> {
  words(node: N): readonly string[];
  parent(node: N): N | undefined;
  previousSiblings(node: N): readonly N[];
}

const COMBINATOR = /\s*([>+~])\s*|\s+/;

export const formatStyleSubject = (subject: StyleSubject): string =>
  subject.compounds
    .map((compound, index) => {
      const text = compound.length > 0 ? compound.join(".") : "*";
      const combinator = subject.combinators[index - 1];
      return index === 0 ? text : combinator === " " ? ` ${text}` : ` ${combinator} ${text}`;
    })
    .join("");

export const parseStyleSubject = (key: string): StyleSubject => {
  const compounds: string[][] = [];
  const combinators: StyleSubjectCombinator[] = [];
  const pieces = key.trim().split(COMBINATOR);
  for (let i = 0; i < pieces.length; i += 2) {
    const piece = pieces[i] ?? "";
    compounds.push(piece === "*" ? [] : piece.split(".").filter(Boolean));
    if (i + 1 < pieces.length) {
      combinators.push((pieces[i + 1] ?? " ") as StyleSubjectCombinator);
    }
  }
  return { compounds, combinators };
};

export const isUniversalSubject = (subject: StyleSubject): boolean => subject.compounds.at(-1)?.length === 0;

export const subjectAnchor = (subject: StyleSubject): StyleSubject | undefined =>
  subject.compounds.length > 1
    ? { compounds: subject.compounds.slice(0, -1), combinators: subject.combinators.slice(0, -1) }
    : undefined;

export const matchesStyleSubject = <N>(subject: StyleSubject, node: N, tree: StyleSubjectTree<N>): boolean => {
  const matchAt = (index: number, at: N): boolean => {
    const words = tree.words(at);
    if (!subject.compounds[index]!.every((word) => words.includes(word))) {
      return false;
    }
    if (index === 0) {
      return true;
    }
    const combinator = subject.combinators[index - 1];
    if (combinator === ">") {
      const parent = tree.parent(at);
      return parent !== undefined && matchAt(index - 1, parent);
    }
    if (combinator === " ") {
      for (let ancestor = tree.parent(at); ancestor !== undefined; ancestor = tree.parent(ancestor)) {
        if (matchAt(index - 1, ancestor)) {
          return true;
        }
      }
      return false;
    }
    const siblings = tree.previousSiblings(at);
    return combinator === "+" ? siblings.length > 0 && matchAt(index - 1, siblings[0]!) : siblings.some((sibling) => matchAt(index - 1, sibling));
  };
  return subject.compounds.length > 0 && matchAt(subject.compounds.length - 1, node);
};
