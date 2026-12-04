import { Button, ErrorIcon } from "@impower/impower-ui/components";
import { useId } from "preact/hooks";
import { saveStatusOf } from "../../workspace/saveStatus";
import workspace from "../../workspace/WorkspaceStore";
import LocalStorageStatus from "./LocalStorageStatus";

const STATUS_BUTTON =
  "inline-flex cursor-pointer items-center gap-1 rounded-sm px-0 text-[12px]/[18px] text-muted outline-none in-data-[layout=phone]:text-[11px]/[1.4] in-data-[layout=compact]:text-[11px]/[1.4] hover:underline focus-visible:underline data-[tone=saved]:text-success data-[tone=pending]:text-primary data-[tone=error]:text-danger [&_svg]:size-3.5";

export default function SaveStatusLine() {
  const status = saveStatusOf(workspace.signals.storageStatus.value, workspace.importProgress.value);
  const id = useId();

  if (!status) {
    return (
      <span class="skeleton-sheen block h-[18px] w-20 in-data-[layout=phone]:h-[15.4px] in-data-[layout=compact]:h-[15.4px] rounded-full text-transparent">
        {saveStatusOf("cached")?.text}
      </span>
    );
  }

  return (
    <div role="status" aria-live="polite" class="flex h-[18px] in-data-[layout=phone]:h-auto in-data-[layout=compact]:h-auto">
      <label class="inline-hit-bar h-full">
        {status.tone !== "error" ? (
          <LocalStorageStatus status={status} buttonClass={STATUS_BUTTON} />
        ) : (
          <Button
            variant="bare"
            data-tone={status.tone}
            class={STATUS_BUTTON}
            id={id}
            aria-labelledby={id}
            title="Open Save & backup"
            onClick={async () => {
              const { Workspace } = await import("../../workspace/Workspace");
              Workspace.window.navigateTo("settings", "save-settings");
            }}
          >
            <ErrorIcon />
            {status.text}
          </Button>
        )}
      </label>
    </div>
  );
}
