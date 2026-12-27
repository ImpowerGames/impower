import { type Chunk } from "./Chunk";

export interface Phrase {
  tag?: string;
  target?: string;
  button?: string;
  text?: string;
  control?: string;
  assets?: string[];
  args?: string[];
  writeDirective?: true;
  writeOpens?: true;
  writeStart?: true;
  typewriterTarget?: string;
  unvoiced?: true;

  chunks?: Chunk[];
}
