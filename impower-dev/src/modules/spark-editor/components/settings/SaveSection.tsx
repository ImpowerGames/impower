import {
  Button,
  DeviceIcon,
  DownloadIcon,
  FolderIcon,
  PlusIcon,
  SettingsList,
  SettingsRow,
  SettingsSection,
} from "@impower/impower-ui/components";
import { useRef, useState } from "preact/hooks";
import { downloadProjectZip } from "../../utils/downloadProjectZip";
import { importOutcomeSentence } from "../../workspace/projectImport";
import workspace from "../../workspace/WorkspaceStore";
import { localSaveLabel } from "../../workspace/saveStatus";
import type { SettingsSectionInfo } from "./sections";

type WorkspaceWindow =
  (typeof import("../../workspace/Workspace"))["Workspace"]["window"];

const withWindow = async (act: (win: WorkspaceWindow) => unknown) => {
  const { Workspace } = await import("../../workspace/Workspace");
  await act(Workspace.window);
};

type Backup = "idle" | "working" | "failed";

const BACKUP_DETAIL: Record<Backup, string> = {
  idle: "Every script and asset as a .zip, named after the project.",
  working: "Preparing the .zip…",
  failed: "Could not create the backup. Try again.",
};

const IMPORT_DETAIL =
  "Replace this project with the contents of a backup. Files the backup lacks are removed.";

export default function SaveSection({ section }: { section: SettingsSectionInfo }) {
  const storageStatus = workspace.signals.storageStatus.value;
  const localLabel = localSaveLabel(storageStatus);
  const [backup, setBackup] = useState<Backup>("idle");
  const picker = useRef<HTMLInputElement | null>(null);

  const download = async () => {
    setBackup("working");
    setBackup((await downloadProjectZip()) ? "idle" : "failed");
  };

  const choose = (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = "";
    if (file) {
      void withWindow((win) => win.requestProjectReplace(file));
    }
  };

  const importOutcome = workspace.signals.importOutcome.value;
  const outcomeSentence = importOutcome && importOutcomeSentence(importOutcome);
  const importDetail =
    storageStatus === "importing" ? (
      "Replacing the project…"
    ) : storageStatus === "import_error" || importOutcome?.status === "failed" ? (
      <span class="text-error-strong">
        {outcomeSentence ?? "Could not import that backup."}
      </span>
    ) : (
      outcomeSentence ?? IMPORT_DETAIL
    );

  return (
    <SettingsSection id={section.id} title={section.title}>
      <SettingsList>
        <SettingsRow
          id="save-device"
          icon={<DeviceIcon />}
          name="Saved to this device"
          detail="Saved as you write. (Clearing your browser's site data may irrevocably delete your data.)"
          control={
            <span
              data-local-save
              class="flex-none rounded-[5px] bg-elevated px-[9px] py-[5px] text-[11px]/[1.4] font-semibold tracking-[0.05em]"
            >
              {localLabel}
            </span>
          }
        />
        <SettingsRow
          id="save-backup"
          icon={<DownloadIcon />}
          name="Download a backup"
          detail={
            backup === "failed" ? (
              <span class="text-error-strong">{BACKUP_DETAIL.failed}</span>
            ) : (
              BACKUP_DETAIL[backup]
            )
          }
          control={
            <Button
              variant="quiet"
              disabled={backup === "working"}
              onClick={() => void download()}
            >
              <DownloadIcon />
              <span>Download .zip</span>
            </Button>
          }
        />
        <SettingsRow
          id="save-import"
          icon={<PlusIcon />}
          name="Import a project"
          detail={importDetail}
          control={
            <>
              <input
                ref={picker}
                type="file"
                accept=".zip"
                class="hidden"
                aria-hidden="true"
                tabIndex={-1}
                onChange={(e) => choose(e.currentTarget)}
              />
              <Button
                variant="quiet"
                disabled={storageStatus === "importing"}
                onClick={() => picker.current?.click()}
              >
                <FolderIcon />
                <span>Choose a .zip…</span>
              </Button>
            </>
          }
        />
      </SettingsList>
    </SettingsSection>
  );
}
