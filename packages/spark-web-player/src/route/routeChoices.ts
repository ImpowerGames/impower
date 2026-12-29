import type {
  RoutePin,
  SetRoutePinsParams,
} from "@impower/spark-editor-protocol/src/protocols/preview/SetRoutePinsMessage";

export const followsPlayed = (choices: SetRoutePinsParams): boolean =>
  choices.played !== undefined && choices.followPlayed !== false;

export const followedChoices = (choices: SetRoutePinsParams): RoutePin[] =>
  followsPlayed(choices) ? choices.played! : [];

const keyOf = (pins: readonly RoutePin[]) =>
  JSON.stringify(
    pins.map((pin) => JSON.stringify([pin.uri, pin.line, pin.offer])).sort(),
  );

export const steersAlike = (
  a: SetRoutePinsParams,
  b: SetRoutePinsParams,
): boolean =>
  keyOf(a.pins) === keyOf(b.pins) &&
  keyOf(followedChoices(a)) === keyOf(followedChoices(b));

export const sameRouteChoices = (
  a: SetRoutePinsParams,
  b: SetRoutePinsParams,
): boolean =>
  steersAlike(a, b) &&
  (a.played === undefined) === (b.played === undefined) &&
  keyOf(a.played ?? []) === keyOf(b.played ?? []) &&
  followsPlayed(a) === followsPlayed(b);
