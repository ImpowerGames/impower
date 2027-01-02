import { describe, expect, test } from "vitest";
import { namePresenceSubjects } from "../../../sparkle-style-transformer/src/utils/presenceSubject";

const anywhere = ':is([data-presence="initial"],[data-presence="initial"] *)';
const within = (subject: string) => `:is([data-presence="initial"],[data-presence="initial"] :where(${subject}))`;

describe("a presence mark names the element its rule styles (#5109)", () => {
  test.each([
    ["a nested rule", `&${anywhere}`, `&${within("&")}`],
    ["a class", `.line${anywhere}`, `.line${within(".line")}`],
    ["a class with more conditions", `.line[side=left]${anywhere}:hover`, `.line[side=left]${within(".line")}:hover`],
    ["the last part of a path", `> .line > .content${anywhere}`, `> .line > .content${within(".content")}`],
    ["a part inside the marked one", `&${anywhere} > .line`, `&${within("&")} > .line`],
    ["each selector of a list", `&${anywhere}, .line${anywhere}`, `&${within("&")}, .line${within(".line")}`],
    ["a pseudo-element", `&${anywhere}::before`, `&${within("&")}::before`],
  ])("%s", (_, selector, expected) => {
    expect(namePresenceSubjects(selector)).toBe(expected);
  });

  test.each([
    ["no class to name", `> ${anywhere}`],
    ["an element name", `img${anywhere}`],
    ["a mark inside a function", `&:not(${anywhere})`],
    ["a mark inside quotes", `&[title='${anywhere}']`],
    ["no mark", "&:hover > .line"],
  ])("%s is left as written", (_, selector) => {
    expect(namePresenceSubjects(selector)).toBe(selector);
  });
});
