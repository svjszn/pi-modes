import { VERSION } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { WorkspacePage } from "./workspace-screen.ts";

export function notify(ctx: ExtensionContext, text: string, error = false) {
  if (ctx.hasUI) ctx.ui.notify(text, error ? "error" : "info"); else console.error(text);
}
export function result(data: unknown) { return { content: [{ type: "text" as const, text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }], details: {} }; }

export async function screen(pi: ExtensionAPI, ctx: ExtensionCommandContext, title: string, pages: WorkspacePage[], hint: string,
  actions: Record<string, string> = {}, initial = 0): Promise<{ action: string; page: number } | undefined> {
  const [{ createWorkspaceScreen }, { createLogoHeader }, { createUiTheme }] = await Promise.all([
    import("./workspace-screen.ts"), import("./logo-header.ts"), import("./theme.ts"),
  ]);
  let selected: { action: string; page: number } | undefined;
  await ctx.ui.custom((tui, nativeTheme, _keys, done) => {
    const theme = createUiTheme({ mode: nativeTheme.appearance });
    const measure = { CURSOR_MARKER, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi };
    const header = createLogoHeader(truncateToWidth, {
      version: VERSION, getModel: () => ctx.model, getThinkingLevel: () => pi.getThinkingLevel(), getCwd: () => ctx.cwd,
    }, theme);
    const footer = tui.children.at(-1);
    return createWorkspaceScreen({ title, tui, theme, measure, done, pages, hint, actions, initial,
      onAction: (action, page) => { selected = { action, page }; },
      renderHeader: (width) => header.render(width), renderFooter: (width) => footer?.render(width),
    });
  }, { overlay: true, overlayOptions: { width: "100%", maxHeight: "100%", row: 0, col: 0, margin: 0 } });
  return selected;
}
export async function edit(pi: ExtensionAPI, ctx: ExtensionCommandContext, title: string, text: string) {
  if (ctx.mode !== "tui") return ctx.hasUI ? ctx.ui.editor(title, text) : undefined;
  const [{ createWorkspaceEditor }, { createLogoHeader }, { createUiTheme }] = await Promise.all([
    import("./workspace-screen.ts"), import("./logo-header.ts"), import("./theme.ts"),
  ]);
  let saved: string | undefined;
  await ctx.ui.custom((tui, nativeTheme, _keys, done) => {
    const theme = createUiTheme({ mode: nativeTheme.appearance }), measure = { CURSOR_MARKER, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi };
    const header = createLogoHeader(truncateToWidth, {
      version: VERSION, getModel: () => ctx.model, getThinkingLevel: () => pi.getThinkingLevel(), getCwd: () => ctx.cwd,
    }, theme);
    const footer = tui.children.at(-1);
    return createWorkspaceEditor({ title, text, tui, theme, measure, done, onSave: (value) => { saved = value; },
      renderHeader: (width) => header.render(width), renderFooter: (width) => footer?.render(width),
    });
  }, { overlay: true, overlayOptions: { width: "100%", maxHeight: "100%", row: 0, col: 0, margin: 0 } });
  return saved;
}
