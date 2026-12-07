import { carryDirective } from "../../src/compiler/utils/carryDirective";
import { createSparkdownParser } from "../../src/compiler/utils/createSparkdownParser";
import { directiveCode } from "../../src/display/displayStyle";

const parser = createSparkdownParser();

const carriedLine = (line: string): string => {
  const prefix = "scene start\n  Line ";
  const source = `${prefix}${line}\nend\n`;
  const read = (from: number, to: number) => source.slice(from, to);
  const end = prefix.length + line.length;
  let out = "";
  let at = prefix.length;
  parser.parse(source).iterate({
    enter: (ref) => {
      if (ref.to <= at || ref.from >= end) return ref.from < end ? undefined : false;
      if (ref.name !== "ImageCommand" && ref.name !== "AudioCommand") return undefined;
      const carried = carryDirective(ref.node, read);
      if (carried && carried.to <= end) {
        out += source.slice(at, ref.from) + directiveCode(carried.directive);
        at = carried.to;
      }
      return false;
    },
  });
  return out + source.slice(at, end);
};

export function carriedText(written: string): string {
  return written.split("\n").map(carriedLine).join("\n");
}
