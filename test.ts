import assert from "node:assert/strict";
import test from "node:test";
import type { TestContext } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createAgentSession, createCodemodeExtension, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { assistantFixture, present } from "./test/helpers.ts";

const entry = fileURLToPath(new URL("./dist/index.js", import.meta.url));

async function fixture(t: TestContext, disableCode = false) {
  const base = fileURLToPath(new URL("./.local/modes-tests", import.meta.url));
  mkdirSync(base, { recursive: true });
  const cwd = mkdtempSync(join(base, "case-")), agentDir = join(cwd, "profile");
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  const settingsManager = SettingsManager.inMemory({ extensions: disableCode ? ["-builtin:codemode"] : [] });
  const modelRuntime = await ModelRuntime.create({ modelsPath: null, refreshOnCreate: false,
    credentials: { async read() {}, async list() { return []; }, async modify() {}, async delete() {} } });
  const loader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, additionalExtensionPaths: [entry],
    extensionFactories: [{ name: "codemode", factory: createCodemodeExtension(), builtin: true, replaceable: true }],
    noSkills: true, noContextFiles: true, noPromptTemplates: true, noThemes: true });
  await loader.reload();
  assert.deepEqual(loader.getExtensions().errors, []);
  const extension = present(loader.getExtensions().extensions.find(e => e.commands.has("mode")));
  assert.deepEqual([...extension.commands.keys()].sort(), ["mode", "plan"]);
  assert.deepEqual([...extension.tools.keys()], ["update_plan"]);
  assert.deepEqual([...extension.shortcuts.keys()].sort(), ["alt+m", "shift+down", "shift+up"]);
  const { session } = await createAgentSession({ cwd, agentDir, settingsManager, modelRuntime,
    resourceLoader: loader, sessionManager: SessionManager.inMemory(cwd) });
  t.after(() => {
    session.dispose();
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    assert.ok(resolve(cwd).startsWith(base + sep));
    rmSync(cwd, { force: true, recursive: true });
  });
  await session.bindExtensions({ mode: "print" });
  const sent: unknown[] = [];
  session.sendUserMessage = async content => { sent.push(content); };
  session.agent.state.messages.push(assistantFixture([{ type: "toolCall", id: "fixture", name: "codemode", arguments: {} }], { stopReason: "toolUse" }));
  const run = session.extensionRunner.createToolContext("fixture", undefined);
  const call = (name: string, args: unknown) => run.executeTool(name, args);
  const cycle = (key: "alt+m" | "shift+up" | "shift+down" = "alt+m") =>
    present(extension.shortcuts.get(key)).handler(session.extensionRunner.createCommandContext());
  return { session, cwd, sent, call, cycle };
}

test("standalone planning gates nested tools and interactive shell until explicit execution", async t => {
  const { session, cwd, sent, call } = await fixture(t);
  writeFileSync(join(cwd, "sample.txt"), "original");
  await session.prompt("/mode plan");
  assert.equal((await call("read", { path: "sample.txt" })).isError, false);
  const write = () => call("write", { path: "sample.txt", content: "updated" });
  assert.match(JSON.stringify(await write()), /Plan mode/);
  assert.match(JSON.stringify(await call("bash", { command: "echo blocked" })), /Plan mode/);
  const shell = await session.extensionRunner.emitUserBash({ type: "user_bash", cwd, command: "echo blocked", excludeFromContext: false });
  assert.equal(shell?.result?.exitCode, 1);
  const proposal = await call("update_plan", { goal: "Update sample", steps: [{ text: "Save file", status: "pending" }] });
  assert.equal(proposal.isError, false, JSON.stringify(proposal));
  await session.prompt("/mode auto");
  await session.prompt("/mode plan");
  assert.equal(sent.length, 0);
  assert.match(JSON.stringify(await call("update_plan", {})), /Update sample/);
  assert.match(JSON.stringify(await write()), /Plan mode/);
  assert.equal(readFileSync(join(cwd, "sample.txt"), "utf8"), "original");
  await session.prompt("/plan execute");
  assert.equal(sent.length, 1);
  assert.equal((await write()).isError, false);
});

test("Alt+M cycles through native codemode and restores the original tool list", async t => {
  const { session, cycle, sent } = await fixture(t);
  const before = session.getActiveToolNames().sort();
  await cycle();
  await cycle();
  assert.ok(session.getActiveToolNames().includes("codemode"));
  await cycle();
  assert.deepEqual(session.getActiveToolNames().sort(), before);
  assert.equal(sent.length, 0);
});

test("Shift+Up and Shift+Down wrap in opposite directions and keep the draft paused on exit", async t => {
  const { session, cycle, call, sent } = await fixture(t);
  const before = session.getActiveToolNames().sort();
  await cycle("shift+up");
  assert.ok(session.getActiveToolNames().includes("codemode"));
  await cycle("shift+up");
  assert.match(JSON.stringify(await call("write", { path: "sample.txt", content: "updated" })), /Plan mode/);
  assert.equal((await call("update_plan", { goal: "Keep me" })).isError, false);
  await cycle("shift+up");
  assert.deepEqual(session.getActiveToolNames().sort(), before);
  await cycle("shift+down");
  assert.match(JSON.stringify(await call("update_plan", {})), /Keep me/);
  await cycle("shift+down");
  assert.ok(session.getActiveToolNames().includes("codemode"));
  await cycle("shift+down");
  assert.deepEqual(session.getActiveToolNames().sort(), before);
  assert.equal(sent.length, 0);
});

test("unavailable codemode cannot silently release the planning guard", async t => {
  const { session, cycle, call } = await fixture(t, true);
  await cycle("shift+up");
  await session.prompt("/mode code");
  assert.match(JSON.stringify(await call("write", { path: "sample.txt", content: "updated" })), /Plan mode/);
  await cycle("shift+down");
  assert.equal(session.getActiveToolNames().includes("codemode"), false);
  assert.equal((await call("write", { path: "sample.txt", content: "updated" })).isError, false);
});
