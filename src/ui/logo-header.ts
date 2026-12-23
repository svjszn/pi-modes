import type { truncateToWidth as truncate } from "@earendil-works/pi-tui";
import { hasModel } from "../lib/startup.ts";
import { getAppearance } from "../lib/appearance.ts";
import { createUiTheme } from "./theme.ts";

export interface HeaderInfo {
  version: string;
  getModel(): { id: string; name?: string; provider?: string; api?: string } | undefined;
  getThinkingLevel(): string;
  getCwd?(): string;
  getAuthNotice?(): string | undefined;
  getToolsExpanded?(): boolean;
}

/** The standalone package and command overlays use only Pi's public header slot. */
export function createLogoHeader(truncateToWidth: typeof truncate, info: HeaderInfo, palette = createUiTheme()) {
  const ink = (text: string) => palette.fg("primary", text);
  return {
    invalidate() {},
    render(width: number): string[] {
      // The modern mark keeps its 4×4 square grid (two columns per pixel).
      // The legacy slab-serif π is wider: 8 columns by 3 rows gives a 4:3
      // silhouette in a terminal. Half/quarter blocks keep its serifs thin
      // and the two feet separated without shifting the header's text inset.
      const logo = getAppearance().legacyLogo
        ? ["▀██▀▀██▀", " ██  ██ ", "▄██▖▗██▄"]
        : ["██████  ", "██  ██  ", "████  ██", "██    ██"];
      const model = info.getModel();
      // Without a model there is no name or effort to report: Pi's placeholder
      // would otherwise read as "unknown with off effort".
      const selected = hasModel(model);
      const modelName = model?.id?.startsWith("gpt-")
        ? model.id.split("-").map((part, index) => index === 0 ? "GPT" : part.charAt(0).toUpperCase() + part.slice(1)).join("-")
        : model?.name ?? model?.id ?? "No model selected";
      const title = ink(palette.bold(`pi coding agent v${info.version}`));
      const subtitle = palette.fg("muted", selected ? `${modelName} with ${info.getThinkingLevel()} effort` : "No model selected");
      const cwd = String(info.getCwd?.() ?? process.cwd()).replace(/[\x00-\x1f\x7f-\x9f]/g, "");
      const labels = [title, subtitle, palette.fg("dim", cwd)];
      const content = width >= 32
        ? logo.map((row, index) => `  ${palette.fg("logo", row)}   ${labels[index] ?? ""}`)
        : [...logo.map((row) => `  ${palette.fg("logo", row)}`), ...labels.map((label) => `  ${label}`)];
      const lines = content.map((line) => truncateToWidth(line, width));
      const authNotice = info.getAuthNotice?.();
      if (authNotice) lines.push(truncateToWidth(`  ${palette.fg("muted", authNotice)}`, width));
      return lines;
    },
  };
}
