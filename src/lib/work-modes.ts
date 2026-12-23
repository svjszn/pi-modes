import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { edit, notify, result, screen } from "../ui/workspace-dialog.ts";
import { MODE_STATUS, modeStatus } from "../ui/mode-status.ts";
import { projectFiles, boundedText } from "./project-state.ts";
import { PlanStore, isPlanning, canPlanRead, renderPlan, parsePlan, validatePlan, PLAN_CHANGED, PLAN_ENTRY, PLAN_TOGGLE, PLAN_EXECUTION_GUIDANCE } from "./plan.ts";
import type { Plan } from "./plan.ts";
import { isWorkspaceBookkeeping, isDelegationTool, isUserQuestionTool, workspaceToolPolicy, registerPlanWriter } from "./workspace-tools.ts";
import { CODE_MODE_CHANGED, CODE_MODE_ENTRY, readCodeMode } from "./code-mode.ts";
import type { CodeModeState, WorkMode } from "./code-mode.ts";
import { initialWorkMode } from "./session-preferences.ts";

const string = { type: "string" };
const TASK_WORKFLOW_GUIDANCE = "Keep work within the user's requested scope. When independent reads or searches are already known, batch them using available tools rather than spending one model round trip on each. Return relevant, bounded search results and reuse established findings; reread when edits or new evidence justify it. Preserve dependencies and serialize shared-state mutations. Run required validation, and finish when the requested result and checks are satisfied. Broaden investigation or repeat successful checks when new evidence, changed code, or explicit instructions warrant it. Never bypass permissions or conceal failed or unavailable checks to save time.";
const planSchema = { type: "object", properties: {
  goal: string,
  steps: { type: "array", maxItems: 30, items: { type: "object", properties: {
    text: string, status: { type: "string", enum: ["pending", "in_progress", "completed"] },
  }, required: ["text", "status"], additionalProperties: false } },
  areas: { type: "array", items: string, maxItems: 30 }, checks: { type: "array", items: string, maxItems: 30 },
}, additionalProperties: false };

type Integration = { kind: "standalone"; entry: string } | {
  kind: "workspace";
  initialize(files: ReturnType<typeof projectFiles>, ctx: ExtensionContext): void;
  sections(): Record<string, string>;
};

export function registerWorkModes(pi: ExtensionAPI, integration: Integration) {
  let code: CodeModeState = { enabled: false, added: false };
  let plans: PlanStore;
  let activeSession = "", stateError: string | undefined;
  let storageReady = false;
  let plan: Plan | undefined;
  let stopModeShortcut: (() => void) | undefined;
  let releaseWriter: (() => void) | undefined;
  let ui: ExtensionContext["ui"] | undefined;
  const refreshStatus = () => {
    const label = stateError ? "Plan error" : isPlanning(plan) ? "plan" : code.enabled ? "code" : "auto";
    ui?.setStatus(MODE_STATUS, modeStatus(label));
  };
  const announcePlan = () => {
    refreshStatus();
    pi.events.emit(PLAN_CHANGED, { planning: isPlanning(plan), status: plan?.status });
  };
  const announceCode = () => {
    refreshStatus();
    pi.events.emit(CODE_MODE_CHANGED, { enabled: code.enabled });
  };
  const setCodeMode = (enabled: boolean) => {
    if (code.enabled === enabled) return;
    const previous = pi.getActiveTools();
    const next = enabled ? [...new Set([...previous, "codemode"])]
      : code.added ? previous.filter((name) => name !== "codemode") : previous;
    if (enabled && !pi.getAllTools().some((tool) => tool.name === "codemode" && tool.exposure !== "hidden")) {
      throw new Error("Codemode is unavailable in the active tool selection.");
    }
    const previousMode = code;
    const value = { enabled, added: enabled && !previous.includes("codemode") };
    code = value;
    try {
      pi.setActiveTools(next);
      if (enabled && !pi.getActiveTools().includes("codemode")) throw new Error("Codemode is excluded from the active tool selection.");
      pi.appendEntry(CODE_MODE_ENTRY, value);
    } catch (error) { code = previousMode; pi.setActiveTools(previous); throw error; }
    announceCode();
  };
  const enablePlanReaders = () => {
    // Native defaults often expose only read/bash/edit/write. Activate actual search tools
    // while shell is blocked, without re-enabling tools excluded from the registry by the user.
    const readers = pi.getAllTools().filter((tool) => canPlanRead(tool.name, [tool])).map((tool) => tool.name);
    const active = pi.getActiveTools();
    if (readers.some((name) => !active.includes(name))) pi.setActiveTools([...new Set([...active, ...readers])]);
  };
  const initialize = (ctx: ExtensionContext) => {
    const sessionId = ctx.sessionManager.getSessionId();
    if (activeSession === sessionId && !stateError) return;
    activeSession = sessionId;
    storageReady = false; plan = undefined;
    try {
      const files = projectFiles(ctx.cwd, getAgentDir());
      if (integration.kind === "workspace") integration.initialize(files, ctx);
      plans = new PlanStore(files, sessionId);
      storageReady = true;
      plan = plans.read();
      stateError = undefined;
      // Session metadata remains a fail-closed marker if the saved plan has gone missing.
      const entries = ctx.sessionManager.getEntries();
      const last = entries.filter((e) => e.type === "custom" && e.customType === PLAN_ENTRY).at(-1);
      const inheritedMode = initialWorkMode(entries);
      if (!plan && !last && inheritedMode === "plan") {
        plan = plans.save({ version: 1, status: "planning", goal: "", steps: [], areas: [], checks: [],
          updatedAt: "", toolsBefore: pi.getActiveTools() });
        pi.appendEntry(PLAN_ENTRY, plan);
      }
      if (!plan && last && isPlanning((last as { data?: Plan }).data)) throw new Error("The active plan file is missing. Use /plan cancel or start a new plan.");
      code = readCodeMode(entries);
      if (inheritedMode === "code" && !entries.some((entry) => entry.type === "custom" && entry.customType === CODE_MODE_ENTRY)) setCodeMode(true);
      // The planning barrier wins if a replacement interrupted a transition.
      if (isPlanning(plan) && code.enabled) setCodeMode(false);
      else if (code.enabled) {
        pi.setActiveTools([...new Set([...pi.getActiveTools(), "codemode"])]);
        if (!pi.getActiveTools().includes("codemode")) {
          setCodeMode(false);
          notify(ctx, "Saved code mode is unavailable in the active tool selection. Returned to auto mode.", true);
        }
      }
      if (isPlanning(plan)) enablePlanReaders();
    } catch (error) { stateError = error instanceof Error ? error.message : String(error); }
    announcePlan();
    announceCode();
  };
  const requireState = (ctx: ExtensionContext) => { initialize(ctx); if (stateError) throw new Error(stateError); };
  const savePlan = (value: Plan) => {
    if (isPlanning(value)) setCodeMode(false);
    const wasPlanning = isPlanning(plan);
    const saved = plans.save(value);
    plan = saved;
    try { pi.appendEntry(PLAN_ENTRY, saved); stateError = undefined; }
    catch (error) { stateError = `Could not persist plan session metadata: ${String(error)}`; throw error; }
    finally { announcePlan(); }
    if (isPlanning(plan)) enablePlanReaders();
    else if (wasPlanning && plan.toolsBefore) pi.setActiveTools(plan.toolsBefore);
  };
  const switchMode = (mode: WorkMode, ctx: ExtensionContext) => {
    if (!ctx.isIdle() || ctx.hasPendingMessages()) throw new Error("Wait for the current run and queued messages to finish before switching modes.");
    requireState(ctx);
    if (mode === "code") {
      if (!pi.getAllTools().some((tool) => tool.name === "codemode" && tool.exposure !== "hidden")) throw new Error("Codemode is unavailable in the active tool selection.");
      if (isPlanning(plan)) savePlan({ ...plan!, status: "paused" });
      setCodeMode(true);
    } else {
      setCodeMode(false);
      if (mode === "auto") {
        if (isPlanning(plan)) savePlan({ ...plan!, status: "paused" });
      } else if (!isPlanning(plan)) {
        const draft = plan && !["completed", "cancelled"].includes(plan.status) ? plan : undefined;
        savePlan({ version: 1, goal: "", steps: [], areas: [], checks: [], updatedAt: "", ...draft,
          status: draft?.steps.length ? "ready" : "planning", toolsBefore: pi.getActiveTools() });
      }
    }
  };
  const cycle = (ctx: ExtensionContext, direction: -1 | 1 = 1) => {
    try {
      const available = pi.getAllTools().some((tool) => tool.name === "codemode" && tool.exposure !== "hidden");
      const modes: WorkMode[] = available ? ["auto", "plan", "code"] : ["auto", "plan"];
      const current = isPlanning(plan) ? "plan" : code.enabled ? "code" : "auto";
      const index = modes.indexOf(current);
      switchMode(index < 0 ? "auto" : modes[(index + direction + modes.length) % modes.length], ctx);
    } catch (error) { notify(ctx, error instanceof Error ? error.message : String(error), true); }
  };
  pi.on("session_start", (_event, ctx) => {
    if (integration.kind === "standalone") {
      ui = ctx.hasUI ? ctx.ui : undefined;
      releaseWriter?.();
      releaseWriter = registerPlanWriter(ctx.sessionManager, {
        entry: integration.entry, blocksChanges: () => !!stateError || isPlanning(plan),
      });
    }
    activeSession = ""; initialize(ctx); if (stateError) notify(ctx, stateError, true);
    stopModeShortcut?.();
    if (integration.kind === "workspace") stopModeShortcut = pi.events.on(PLAN_TOGGLE, () => cycle(ctx));
  });
  pi.on("session_shutdown", () => {
    releaseWriter?.(); releaseWriter = undefined;
    ui?.setStatus(MODE_STATUS, undefined);
    ui = undefined;
    stopModeShortcut?.(); stopModeShortcut = undefined;
    activeSession = ""; plan = undefined; stateError = undefined; code = { enabled: false, added: false };
  });
  pi.on("tool_call", (event, ctx) => {
    initialize(ctx);
    // A broken state must not silently disable the planning barrier.
    if (!isPlanning(plan) && !stateError) return;
    const tools = pi.getAllTools();
    if (canPlanRead(event.toolName, tools)) return;
    if (integration.kind === "workspace") {
      if (isUserQuestionTool(event.toolName, tools)) return;
      if (!stateError && isWorkspaceBookkeeping(event.toolName, event.input, tools)) return;
      // The bundled subagent enforces the same restrictions itself.
      if (!stateError && isDelegationTool(event.toolName, tools)) return;
    } else if (!stateError) {
      const policy = workspaceToolPolicy(ctx.sessionManager, event.toolName, event.input, tools);
      if (policy.bookkeeping || policy.delegating || policy.asking) return;
    }
    return { block: true, terminate: true, reason: stateError ? `Workspace state: ${stateError}`
      : `Plan mode: ${event.toolName} is blocked. Read and search only; the user must choose /plan execute before changes.` };
  });
  pi.on("user_bash", (_event, ctx) => {
    initialize(ctx);
    if (isPlanning(plan) || stateError) return { result: {
      output: "Plan mode blocks shell commands. Use /plan execute or /plan cancel first.", exitCode: 1, cancelled: false, truncated: false,
    } };
  });
  const sections = () => {
    const sections: Record<string, string> = integration.kind === "workspace" ? integration.sections() : {};
    if (code.enabled) sections.pi_extended_code_mode = "CODE MODE: Pi's native codemode tool is available alongside ordinary tools. Batch independent reads and searches with JavaScript and Promise.allSettled when useful; await every call and return bounded results with text(). Keep dependent actions and shared-state mutations in order. All nested calls remain subject to the current permissions. Do not bypass blocked tools or omit required validation.";
    if (integration.kind === "workspace" && (!plan || ["cancelled", "completed", "paused"].includes(plan.status))) sections.pi_extended_workflow = TASK_WORKFLOW_GUIDANCE;
    if (plan && !["cancelled", "completed", "paused"].includes(plan.status)) sections.pi_extended_plan =
      `${isPlanning(plan) ? "PLANNING MODE: research and prepare a plan only. No code edits, shell commands, or external side effects. Only the user can approve execution with /plan execute. Use update_plan to persist the proposed goal, steps, affected areas and checks; then present the plan and wait for approval."
        : PLAN_EXECUTION_GUIDANCE}\n\n${renderPlan(plan)}`;
    return sections;
  };
  pi.on("before_agent_start", (event, ctx) => {
    requireState(ctx);
    Object.assign(event.systemPromptOptions.sections, sections());
    // A custom forced prompt still receives our additions without replacing its baseline.
    if (event.systemPromptOptions.forceSystemPrompt !== undefined) return {
      systemPrompt: `${event.systemPrompt}\n\n${Object.values(sections()).join("\n\n")}`,
    };
  });
  pi.registerCommand("mode", {
    description: "Choose auto, plan, or code mode (native codemode plus ordinary tools)",
    getArgumentCompletions: (prefix) => ["auto", "plan", "code"].filter((mode) => mode.startsWith(prefix.trim().toLowerCase())).map((mode) => ({ value: mode, label: mode })),
    handler: async (args, ctx) => {
      try {
        const mode = args.trim().toLowerCase();
        if (!mode) { requireState(ctx); notify(ctx, `Mode: ${isPlanning(plan) ? "plan" : code.enabled ? "code" : "auto"}. Use /mode auto, /mode plan, or /mode code.`); return; }
        if (mode !== "auto" && mode !== "plan" && mode !== "code") throw new Error("Use /mode auto, /mode plan, or /mode code.");
        switchMode(mode, ctx); notify(ctx, `${mode === "code" ? "Code mode" : mode === "plan" ? "Plan mode" : "Auto mode"} enabled. Current permissions are unchanged.`);
      } catch (error) { notify(ctx, error instanceof Error ? error.message : String(error), true); }
    },
  });
  pi.registerTool({ name: "update_plan", label: "Update plan", parameters: planSchema,
    description: "Read the active plan with {} or update its goal, steps [{text,status}], areas and checks. Only available after the user starts /plan. Cannot approve execution. During execution only step status changes are allowed.",
    promptSnippet: "Persist an approved planning workflow and track its steps",
    async execute(_id, params, signal, _onUpdate, ctx) {
      requireState(ctx); if (signal?.aborted) throw new Error("Cancelled.");
      if (!plan || ["cancelled", "completed", "paused"].includes(plan.status)) throw new Error("No active plan. Only the user can start /plan.");
      const patch = params as Partial<Pick<Plan, "goal" | "steps" | "areas" | "checks">>;
      if (!Object.keys(patch).length) return result(plan);
      const next = validatePlan({ ...plan, ...patch });
      if (plan.status === "executing") {
        if (next.goal !== plan.goal || JSON.stringify(next.areas) !== JSON.stringify(plan.areas) || JSON.stringify(next.checks) !== JSON.stringify(plan.checks)
          || JSON.stringify(next.steps.map((s) => s.text)) !== JSON.stringify(plan.steps.map((s) => s.text))) throw new Error("The approved plan changed. Ask the user to edit/replan before executing a different plan.");
        if (next.steps.length && next.steps.every((s) => s.status === "completed")) next.status = "completed";
      } else { next.status = next.steps.length ? "ready" : "planning"; next.steps.forEach((s) => { s.status = "pending"; }); }
      savePlan(next); return result(plan);
    },
  });

  const planAction = async (action: string, goal: string, ctx: ExtensionCommandContext) => {
    if (!storageReady) throw new Error(stateError ?? "Project storage is unavailable.");
    if (action === "cancel") {
      if (stateError) {
        const marker = ctx.sessionManager.getEntries().filter((e) => e.type === "custom" && e.customType === PLAN_ENTRY).at(-1);
        const previous = (marker as { data?: Plan } | undefined)?.data?.toolsBefore;
        savePlan({ version: 1, status: "cancelled", goal: "", steps: [], areas: [], checks: [], updatedAt: "", toolsBefore: previous });
        if (previous) pi.setActiveTools(previous);
      }
      else if (plan) savePlan({ ...plan, status: "cancelled" });
      notify(ctx, "Plan cancelled. Current permissions are unchanged."); return;
    }
    if (action !== "start") requireState(ctx);
    if (action === "execute") {
      if (!plan || !["ready", "paused", "executing"].includes(plan.status) || !plan.goal || !plan.steps.length) throw new Error("Prepare a goal and plan steps before execution.");
      savePlan({ ...plan, status: "executing" });
      pi.sendUserMessage(`Execute the approved plan. Follow its steps and current permissions.\n\n${renderPlan(plan!)}`, { deliverAs: "followUp" }); return;
    }
    if (action === "edit") {
      if (!plan) throw new Error("Start a plan first with /plan <goal>.");
      const text = await edit(pi, ctx, "Edit plan", renderPlan(plan));
      if (text !== undefined) savePlan(parsePlan(text, plan)); return;
    }
    if (action === "start") {
      const value = boundedText(goal, "Goal", 4_000);
      // Capture the loadout after releasing code mode, so cancelling or executing
      // this plan cannot restore a codemode tool owned by the previous mode.
      setCodeMode(false);
      savePlan({ version: 1, status: "planning", goal: value, steps: [], areas: [], checks: [], updatedAt: "",
        toolsBefore: isPlanning(plan) && plan?.toolsBefore ? plan.toolsBefore : pi.getActiveTools() });
      if (value) pi.sendUserMessage(`Research and prepare a plan for this goal. Save it with update_plan, then wait for my approval.\n\n${value}`, { deliverAs: "followUp" });
      else notify(ctx, "Plan mode enabled. Describe the task; changes are blocked until /plan execute.");
    }
  };
  pi.registerCommand("plan", { description: "Plan safely, edit steps, then explicitly approve execution",
    handler: async (args, ctx) => {
      try {
        initialize(ctx);
        if (!ctx.isIdle()) throw new Error("Wait for the current run to finish before changing the plan.");
        const value = args.trim();
        if (["execute", "cancel", "edit", "start"].includes(value)) { await planAction(value, "", ctx); return; }
        if (value && value !== "show") { await planAction("start", value, ctx); return; }
        requireState(ctx);
        if (ctx.mode !== "tui") { notify(ctx, plan ? `Plan: ${plan.status}\n${renderPlan(plan)}` : "No plan. Use /plan <goal>, /plan start, /plan execute, or /plan cancel."); return; }
        for (;;) {
          const selected = await screen(pi, ctx, "Plan", [{ label: plan?.status ?? "No active plan", lines: () => plan
            ? [...renderPlan(plan).split("\n"), "", "Execution respects the current tool permissions."]
            : ["Start plan mode, then describe the task.", "Read and search are allowed; code changes and shell commands are blocked."] }],
            "s start · e edit · x execute · c cancel · esc close", { s: "start", e: "edit", x: "execute", c: "cancel" });
          if (!selected) break;
          await planAction(selected.action, "", ctx);
          if (selected.action !== "edit") break;
        }
      } catch (error) { notify(ctx, String(error instanceof Error ? error.message : error), true); }
    },
  });
  return { cycle, requireState, sections, planning: () => isPlanning(plan) };
}
