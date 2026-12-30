import { expect, test } from "vitest";
import { formatSource } from "./formatSource";

const FORMATTED = `define character.MIA {
  avatar = image.mia@night:face.sad
}

define character.SAM {
  avatar = image.mia:zoom.2:tongue.in
}

scene start
  & looks = { image.mia:sad, cover = image.mia:happy }
  & look = ready and image.mia:face.sad:arms.phone_left
end
`;

test("a picture with options is left as it is written (I-4766)", () => {
  expect(formatSource(FORMATTED)).toBe(FORMATTED);
});

test("the spaces around a picture with options are set as around the plain picture (I-4766)", () => {
  const loose = FORMATTED.replace("avatar = image.mia@night", "avatar=image.mia@night").replace("{ image.mia:sad, cover = image.mia:happy }", "{image.mia:sad,cover=image.mia:happy}");
  expect(formatSource(loose)).toBe(FORMATTED);
});
