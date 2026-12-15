import type { VmDebug } from "./VmDebug";
import type { VmProgram } from "./VmProgram";
import type { VmReactive } from "./VmReactive";
import type { VmRunning } from "./VmRunning";
import type { VmSavedPositions } from "./VmSavedPositions";
import type { VmSaves } from "./VmSaves";
import type { VmSaveValues } from "./VmSaveValues";
import type { VmSearch } from "./VmSearch";
import type { VmSnapshots } from "./VmSnapshots";
import type { VmValues } from "./VmValues";
import type { VmWriteTracking } from "./VmWriteTracking";

export interface Vm
  extends VmProgram,
    VmRunning,
    VmValues,
    VmSnapshots,
    VmSaves,
    VmSaveValues,
    VmSavedPositions,
    VmDebug,
    VmSearch,
    VmWriteTracking,
    VmReactive {}
