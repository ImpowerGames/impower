import type { Vm } from "@impower/sparkdown/src/vm";
import type { SaveData } from "../types/SaveData";

export const saveRefusal = (
  vm: Pick<Vm, "checkSave" | "placeSavedStatement">,
  saveJSON: string,
): string | null => {
  try {
    const saveData = JSON.parse(saveJSON) as SaveData;
    const checked = vm.checkSave(saveData.story);
    if (!checked.ok) {
      return checked.failure.message;
    }
    if (saveData.beat && vm.placeSavedStatement(saveData.beat) === null) {
      return "The saved line is gone.";
    }
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
};
