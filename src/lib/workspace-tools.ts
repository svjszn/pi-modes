import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ToolInfo } from "@earendil-works/pi-coding-agent";

type Tools = readonly Pick<ToolInfo, "name" | "sourceInfo">[];

// Each standalone package loads its own copy of this module. Match trusted
// tools by the current Pi session and the entry point that registered them.
const planKey = Symbol.for("pi-extended-agent.active-plan-writers");
const memoryKey = Symbol.for("pi-extended-agent.active-memory-tools");
const agentKey = Symbol.for("pi-extended-agent.active-delegation-tools");
const questionKey = Symbol.for("pi-extended-agent.active-question-tools");
interface PlanWriter { entry: string; blocksChanges(): boolean }
const registry = globalThis as typeof globalThis & {
  [planKey]?: WeakMap<object, PlanWriter>;
  [memoryKey]?: WeakMap<object, { entry: string }>;
  [agentKey]?: WeakMap<object, { entry: string }>;
  [questionKey]?: WeakMap<object, { entry: string }>;
};
const writers = registry[planKey] ??= new WeakMap<object, PlanWriter>();
const memories = registry[memoryKey] ??= new WeakMap<object, { entry: string }>();
const agents = registry[agentKey] ??= new WeakMap<object, { entry: string }>();
const questions = registry[questionKey] ??= new WeakMap<object, { entry: string }>();

export function registerPlanWriter(session: object, writer: PlanWriter) {
  writers.set(session, writer);
  return () => { if (writers.get(session) === writer) writers.delete(session); };
}

export function registerMemoryTool(session: object, entry: string) {
  const tool = { entry };
  memories.set(session, tool);
  return () => { if (memories.get(session) === tool) memories.delete(session); };
}

export function registerDelegationTool(session: object, entry: string) {
  const tool = { entry };
  agents.set(session, tool);
  return () => { if (agents.get(session) === tool) agents.delete(session); };
}

export function registerQuestionTool(session: object, entry: string) {
  const tool = { entry };
  questions.set(session, tool);
  return () => { if (questions.get(session) === tool) questions.delete(session); };
}

export function planBlocksChanges(session: object) {
  return writers.get(session)?.blocksChanges() ?? false;
}

function isMemoryRead(input: unknown) {
  const action = (input as { action?: unknown })?.action;
  return action === "list" || action === "read";
}

export function workspaceToolPolicy(session: object, name: string, input: unknown, tools: Tools) {
  const owner = name === "ask_user" ? questions.get(session)
    : name === "task" ? agents.get(session) : name === "update_plan" ? writers.get(session)
    : name === "project_memory" && isMemoryRead(input) ? memories.get(session) : undefined;
  const source = owner && tools.find(tool => tool.name === name)?.sourceInfo?.path;
  const verified = !!source && resolve(source) === owner?.entry;
  return {
    planning: planBlocksChanges(session),
    bookkeeping: verified && (name === "project_memory" || name === "update_plan"),
    asking: verified && name === "ask_user",
    delegating: verified && name === "task",
  };
}

/** Trust our own tools by their extension origin, never just a convenient tool name. */
function fromExtension(name: string, tools: Tools, extension: string) {
  const source = tools.find((tool) => tool.name === name)?.sourceInfo?.path;
  if (!source) return false;
  return [`${extension}.js`, `${extension}.ts`].some((file) =>
    resolve(source) === resolve(fileURLToPath(new URL(`../extensions/${file}`, import.meta.url))));
}
export function isWorkspaceTool(name: string, tools: Tools) {
  if (name !== "project_memory" && name !== "update_plan") return false;
  return fromExtension(name, tools, "workspace");
}
export function isWorkspaceBookkeeping(name: string, input: unknown, tools: Tools) {
  return isWorkspaceTool(name, tools) && (name === "update_plan" || isMemoryRead(input));
}
/**
 * Delegation passes the parent's plan and deny barriers because the subagent
 * carries them itself: its own guard clamps it to read and search tools, and any
 * call beyond that is blocked inside the subagent rather than at this boundary.
 */
export function isDelegationTool(name: string, tools: Tools) {
  return name === "task" && fromExtension(name, tools, "agents");
}

/** Asking collects information only; it never grants permissions or approves a plan. */
export function isUserQuestionTool(name: string, tools: Tools) {
  return name === "ask_user" && fromExtension(name, tools, "ask-user");
}
