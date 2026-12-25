/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

export interface Extent {
  consumed: number;
  needed: number;
  takesText: boolean;
  anchored: boolean;
  anchorMayMove: boolean;
}

const ZERO_WIDTH_ESCAPES = "bBGAzZ";

const LEAD_SURROGATE_PAIR = /^[dD][89abAB][0-9a-fA-F]{2}\\u[dD][c-fC-F][0-9a-fA-F]{2}$/;

const NOTHING: Extent = {
  consumed: 0,
  needed: 0,
  takesText: false,
  anchored: false,
  anchorMayMove: false,
};

const ANCHOR: Extent = { ...NOTHING, anchored: true };

const ANY_TEXT: Extent = { ...NOTHING, takesText: true };

const ONE: Extent = { ...NOTHING, consumed: 1, needed: 1, takesText: true };

class Unreadable extends Error {}

class ExtentReader {
  i = 0;

  constructor(readonly source: string) {}

  fail(): never {
    throw new Unreadable();
  }

  alternation(): Extent {
    let extent = this.sequence();
    while (this.source[this.i] === "|") {
      this.i++;
      const next = this.sequence();
      extent = {
        consumed: Math.min(extent.consumed, next.consumed),
        needed: Math.min(extent.needed, next.needed),
        takesText: extent.takesText || next.takesText,
        anchored: extent.anchored || next.anchored,
        anchorMayMove: extent.anchorMayMove || next.anchorMayMove,
      };
    }
    return extent;
  }

  sequence(): Extent {
    let { consumed, needed, takesText, anchored, anchorMayMove } = NOTHING;
    while (this.i < this.source.length) {
      const c = this.source[this.i];
      if (c === "|" || c === ")") {
        break;
      }
      const atom = this.repeated(this.atom());
      needed = Math.max(needed, consumed + atom.needed);
      consumed += atom.consumed;
      anchorMayMove ||= atom.anchorMayMove || (takesText && atom.anchored);
      takesText ||= atom.takesText;
      anchored ||= atom.anchored;
    }
    return { consumed, needed, takesText, anchored, anchorMayMove };
  }

  repeated(atom: Extent): Extent {
    const { times, repeats } = this.quantifier();
    return {
      ...atom,
      consumed: atom.consumed * times,
      needed: times === 0 ? 0 : atom.consumed * (times - 1) + atom.needed,
      anchorMayMove:
        atom.anchorMayMove || (repeats && atom.takesText && atom.anchored),
    };
  }

  atom(): Extent {
    const source = this.source;
    const c = source[this.i]!;
    switch (c) {
      case "(":
        return this.group();
      case "[":
        this.characterClass();
        return ONE;
      case "\\":
        return this.escape();
      case "^":
      case "$":
        this.i++;
        return NOTHING;
      case "*":
      case "+":
      case "?":
      case "{":
      case "}":
      case "]":
        return this.fail();
      default: {
        const code = source.charCodeAt(this.i);
        const low = source.charCodeAt(this.i + 1);
        this.i +=
          code >= 0xd800 && code <= 0xdbff && low >= 0xdc00 && low <= 0xdfff
            ? 2
            : 1;
        return ONE;
      }
    }
  }

  group(): Extent {
    const source = this.source;
    this.i++;
    let kind: "group" | "lookahead" | "negative" | "lookbehind" = "group";
    if (source[this.i] === "?") {
      const next = source[this.i + 1];
      const after = source[this.i + 2];
      if (next === ":") {
        this.i += 2;
      } else if (next === "=") {
        kind = "lookahead";
        this.i += 2;
      } else if (next === "!") {
        kind = "negative";
        this.i += 2;
      } else if (next === "<" && (after === "=" || after === "!")) {
        kind = "lookbehind";
        this.i += 3;
      } else if (next === "<") {
        const close = source.indexOf(">", this.i);
        if (close < 0) {
          this.fail();
        }
        this.i = close + 1;
      } else {
        const modifiers = /^[a-zA-Z]*(?:-[a-zA-Z]+)?:/.exec(
          source.slice(this.i + 1),
        );
        if (!modifiers) {
          this.fail();
        }
        this.i += 1 + modifiers[0].length;
      }
    }
    const inner = this.alternation();
    if (source[this.i] !== ")") {
      this.fail();
    }
    this.i++;
    if (kind === "group") {
      return inner;
    }
    return {
      consumed: 0,
      needed: kind === "lookahead" ? inner.needed : 0,
      takesText: false,
      anchored: inner.anchored,
      anchorMayMove:
        kind === "lookbehind" ? inner.anchored : inner.anchorMayMove,
    };
  }

  characterClass() {
    const source = this.source;
    this.i++;
    if (source[this.i] === "^") {
      this.i++;
    }
    while (this.i < source.length) {
      const c = source[this.i];
      if (c === "\\") {
        this.i += 2;
        continue;
      }
      if (c === "[") {
        this.fail();
      }
      this.i++;
      if (c === "]") {
        return;
      }
    }
    this.fail();
  }

  escape(): Extent {
    const source = this.source;
    const kind = source[this.i + 1];
    if (kind === undefined) {
      this.fail();
    }
    this.i += 2;
    if (ZERO_WIDTH_ESCAPES.includes(kind)) {
      return kind === "G" ? ANCHOR : NOTHING;
    }
    if (kind >= "1" && kind <= "9") {
      while (/[0-9]/.test(source[this.i] ?? "")) {
        this.i++;
      }
      return ANY_TEXT;
    }
    if (kind === "k") {
      if (source[this.i] !== "<") {
        this.fail();
      }
      const close = source.indexOf(">", this.i);
      if (close < 0) {
        this.fail();
      }
      this.i = close + 1;
      return ANY_TEXT;
    }
    if (
      (kind === "p" || kind === "P" || kind === "u") &&
      source[this.i] === "{"
    ) {
      const close = source.indexOf("}", this.i);
      if (close < 0) {
        this.fail();
      }
      this.i = close + 1;
      return ONE;
    }
    if (kind === "u") {
      this.i += LEAD_SURROGATE_PAIR.test(source.slice(this.i, this.i + 10))
        ? 10
        : 4;
    } else if (kind === "x") {
      this.i += 2;
    } else if (kind === "c") {
      this.i += 1;
    }
    return ONE;
  }

  quantifier(): { times: number; repeats: boolean } {
    const source = this.source;
    const c = source[this.i];
    let times = 1;
    let repeats = c !== "?";
    if (c === "*" || c === "?") {
      this.i++;
      times = 0;
    } else if (c === "+") {
      this.i++;
    } else if (c === "{") {
      const bounds = /^\{(\d+)(,(\d*))?\}/.exec(source.slice(this.i));
      if (!bounds) {
        this.fail();
      }
      this.i += bounds[0].length;
      times = parseInt(bounds[1]!, 10);
      const most = bounds[2] === undefined ? times : bounds[3];
      repeats = most === "" || Number(most) > 1;
    } else {
      return { times, repeats: false };
    }
    if (source[this.i] === "?") {
      this.i++;
    }
    if (/^[*+?{]/.test(source[this.i] ?? "")) {
      this.fail();
    }
    return { times, repeats };
  }
}

export const readExtent = (source: string): Extent | undefined => {
  const reader = new ExtentReader(source);
  try {
    const extent = reader.alternation();
    return reader.i === source.length ? extent : undefined;
  } catch (error) {
    if (error instanceof Unreadable) {
      return undefined;
    }
    throw error;
  }
};
