import { valuePart } from "../display/storyParts";
import { PartsValue } from "./PartsValue";
import { ObjectValue, StringValue } from "./Value";

export function withValueText<T>(payload: T): T | ObjectValue {
  const text =
    payload instanceof ObjectValue ? payload.value?.get("text") : undefined;
  if (!(text instanceof StringValue)) return payload;
  return new ObjectValue(
    new Map((payload as ObjectValue).value).set(
      "text",
      new PartsValue(text.value ? [valuePart(text.value)] : []),
    ),
  );
}
