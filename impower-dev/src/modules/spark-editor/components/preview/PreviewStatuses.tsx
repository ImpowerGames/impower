import { Button, cn, StatusBadge, statusBadgeVariants } from "@impower/impower-ui/components";
import problems from "../../workspace/problems/ProblemsStore";
import {
  playRefusalLink,
  playRefusalTarget,
  playRefusalText,
} from "../../workspace/playRefusal";
import type { PreviewMode } from "../../workspace/settings/settingsSchema";
import statuses, { shownStatuses } from "../../workspace/statuses/StatusesStore";
import workspace from "../../workspace/WorkspaceStore";
import PreviewDebugToolbar, {
  isStopped,
} from "../preview-debug-toolbar/PreviewDebugToolbar";

export interface PreviewStatusesProps {
  mode: PreviewMode;
  inline?: boolean;
}

const revealPlayRefusal = async () => {
  const { Workspace } = await import("../../workspace/Workspace");
  await Workspace.window.revealPlayRefusal();
};

export default function PreviewStatuses({ mode, inline = false }: PreviewStatusesProps) {
  const game = workspace.state.value.preview?.modes?.game;
  const live = !!game?.running || !!game?.starting;
  const refusal = live ? undefined : game?.playRefusal;
  const shown = shownStatuses(statuses.statuses.value, mode);
  const stopped = isStopped(game);
  if (shown.length === 0 && !refusal && !stopped) {
    return null;
  }
  return (
    <div
      data-preview-statuses
      class={cn(
        "pointer-events-none z-[3] flex max-w-[calc(100%-24px)] flex-col items-start gap-2",
        inline ? "relative mx-3 my-2 shrink-0" : "absolute top-3 left-3",
      )}
    >
      <PreviewDebugToolbar />
      {refusal ? (
        <Button
          variant="bare"
          data-status="refusal"
          onClick={() => void revealPlayRefusal()}
          class={cn(
            statusBadgeVariants({ tone: "error" }),
            "pointer-events-auto cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-accent",
          )}
        >
          <span>{playRefusalText(refusal)}.</span>{" "}
          <span class="whitespace-nowrap underline underline-offset-2">
            {playRefusalLink(playRefusalTarget(problems.problems.value, refusal))}
          </span>
        </Button>
      ) : null}
      {shown.map((status) => (
        <StatusBadge
          key={status.key}
          tone={status.tone}
          data-status={status.key}
        >
          {status.text}
        </StatusBadge>
      ))}
    </div>
  );
}
