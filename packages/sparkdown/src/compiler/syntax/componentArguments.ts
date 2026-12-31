import type { ElementNode, PropValue } from "../types/sparkleTypes";

export const componentArguments = ({ params, content }: ElementNode): readonly PropValue[] => {
  if (params?.length) return params;
  return content?.length ? [{ kind: "content", content }] : [];
};
