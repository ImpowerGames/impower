import type { Leave } from "./Presence";

export const waitForShow = (leave: Leave): void => {
  if (leave.shownLater) {
    return;
  }
  const { kind, hide } = leave;
  leave.shownLater = hide;
  leave.hide = () => {
    if (kind === "text") {
      hide(true);
    }
  };
};

export const leaveForGood = (leave: Leave): void => {
  leave.hide = leave.shownLater ?? leave.hide;
  delete leave.shownLater;
};
