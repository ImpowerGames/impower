import {
  HEADER_WORDS,
  chunkOfAddress,
  offsetOfAddress,
} from "./ProgramChunk";
import { Op, auxOf, opOf, readAlternatorPlace } from "./ProgramInstructions";
import type { ProgramRoot } from "./ProgramRoot";
import { authoredLocation } from "./runDocument";

export const alternatorSiteOf = (
  root: ProgramRoot,
  site: number,
): { uri: string; line: number; column: number } | undefined => {
  const at = root.position(chunkOfAddress(site));
  const word =
    at?.sequence.arrays.chunks[at.entry]![HEADER_WORDS + offsetOfAddress(site)];
  const place =
    word !== undefined && opOf(word) === Op.JumpIfFalse
      ? readAlternatorPlace(auxOf(word))
      : undefined;
  const location = place && root.locationOf(site);
  return (
    location && {
      uri: location.uri,
      line: authoredLocation(location).startLine + place.line,
      column: place.column,
    }
  );
};
