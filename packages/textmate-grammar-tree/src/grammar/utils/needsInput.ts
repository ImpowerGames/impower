/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { readExtent } from "./readExtent";

export const needsInput = (source: string, flags: string): boolean =>
  flags.includes("u") &&
  !flags.includes("v") &&
  (readExtent(source)?.needed ?? 0) > 0;
