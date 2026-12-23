import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { fileURLToPath } from "node:url";
import { registerWorkModes } from "./lib/work-modes.ts";

export default function piModes(pi: ExtensionAPI) {
  const { cycle } = registerWorkModes(pi, { kind: "standalone", entry: fileURLToPath(import.meta.url) });
  pi.registerShortcut("shift+up", {
    description: "Previous work mode",
    handler: ctx => cycle(ctx, -1),
  });
  pi.registerShortcut("shift+down", {
    description: "Next work mode",
    handler: ctx => cycle(ctx, 1),
  });
  pi.registerShortcut("alt+m", {
    description: "Cycle Auto, Plan and Code modes",
    handler: ctx => cycle(ctx),
  });
}
