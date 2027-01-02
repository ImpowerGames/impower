import { PRESENCE_STATES, presenceSelector } from "./sparkleSelector";

const COMBINATOR = /[\s>+~,]/;

const SUBJECT = /^(?:&|\.(?:\\[^]|[^\s>+~,.:#[\]()\\])+)/;

const MARKS = PRESENCE_STATES.map((presence) => ({
  anywhere: presenceSelector(presence),
  named: (subject: string) => presenceSelector(presence, `:where(${subject})`),
}));

export const namePresenceSubjects = (selector: string): string => {
  let out = "";
  let subject: string | undefined;
  let compoundStart = true;
  let depth = 0;
  let quote = "";
  for (let i = 0; i < selector.length; i++) {
    const char = selector[i]!;
    if (depth === 0 && !quote) {
      if (COMBINATOR.test(char)) {
        compoundStart = true;
      } else if (compoundStart) {
        compoundStart = false;
        subject = SUBJECT.exec(selector.slice(i))?.[0];
      }
      const mark = subject ? MARKS.find(({ anywhere }) => selector.startsWith(anywhere, i)) : undefined;
      if (mark) {
        out += mark.named(subject!);
        i += mark.anywhere.length - 1;
        continue;
      }
    }
    if (char === "\\") {
      out += selector.slice(i, i + 2);
      i++;
      continue;
    }
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "(" || char === "[") {
      depth++;
    } else if (char === ")" || char === "]") {
      depth--;
    }
    out += char;
  }
  return out;
};
