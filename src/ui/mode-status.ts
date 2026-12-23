import { createUiTheme } from "./theme.ts";

export const MODE_STATUS = "pi-modes";
const palette = createUiTheme();

/** Rebuild colors from known labels so no extension escape sequences enter Pi UI. */
export function modeStatus(label: string) {
  switch (label.toLowerCase()) {
    case "auto": case "auto mode": return palette.fg("effortLow", "auto mode");
    case "plan": case "plan mode": return palette.fg("effortMedium", "plan mode");
    case "code": case "code mode": return palette.fg("effortHigh", "code mode");
    case "plan error": return palette.fg("diffRemoved", "Plan error");
    default: return "";
  }
}
