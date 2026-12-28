import {
  addsAfter,
  fromWord,
  liveEntryProps,
  streamPropOf,
  layoutNamesElement,
  writtenStreamProp,
  type EntryPropOf,
} from "@impower/sparkdown/src/compiler/syntax";
import type { ElementNode, StreamNode } from "@impower/sparkdown/src/compiler/types";
import type { Instructions } from "../../../core/types/Instructions";
import type { StreamEntry } from "../types/StreamState";
import type { StreamSettingsReads } from "./liveStreamSettings";
import { showingName } from "../navigation/layoutPaths";
import type { RefusedProps } from "./refusedProps";
import { refusedAdd, refusedFrom } from "./refusedPropMessages";
import type { StreamAt } from "./streamTemplate";

export interface EntryStart {
  template: ElementNode | undefined;
  propOf: EntryPropOf;
  known: boolean | undefined;
}

export class LiveEntryProps {
  constructor(
    protected _reads: StreamSettingsReads,
    protected _refused: RefusedProps,
  ) {}

  propsAt(node: StreamNode, at: StreamAt, line: Instructions | undefined): EntryPropOf {
    return (template, name) => {
      if (!liveEntryProps(template).includes(name)) {
        return writtenStreamProp(template, name);
      }
      const scopes = this._reads.scopes();
      const read = () => scopes.valueOf(at.layout, template, name, () => this._reads.envAt(node, at));
      return line ? scopes.forLine(line, read) : scopes.apart(read);
    };
  }

  startsAfter({ template, propOf, known }: EntryStart): boolean {
    if (!template || !liveEntryProps(template).includes("add")) {
      return addsAfter(template);
    }
    if (known !== undefined) {
      return known;
    }
    const after = addsAfter(template, propOf);
    const got = after ? undefined : propOf(template, "add");
    if (got !== undefined) {
      this._refused.report("", refusedAdd(got), streamPropOf(template, "add"));
    }
    return after;
  }

  arriving(entry: StreamEntry, template: ElementNode | undefined, at: StreamAt, propOf: EntryPropOf): StreamEntry {
    const layout = showingName(at.layout);
    const { from: _from, ...added } = entry;
    const got = template && liveEntryProps(template).includes("from") ? propOf(template, "from") : undefined;
    if (!template || got === undefined) {
      return added;
    }
    const word = fromWord(template, () => got);
    if (word !== undefined && layoutNamesElement(this._reads.game().program?.sparkle, layout, word, template)) {
      return { ...added, from: word };
    }
    this._refused.report("", refusedFrom(got, layout, word), streamPropOf(template, "from"));
    return added;
  }
}
