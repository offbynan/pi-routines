import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { CronScheduler } from "../src/cronScheduler.ts";

/**
 * Test the tool execute functions directly by capturing what registerTool receives.
 */

import { registerCronCreateTool } from "../src/tools/cronCreate.ts";
import { registerCronDeleteTool } from "../src/tools/cronDelete.ts";
import { registerCronListTool } from "../src/tools/cronList.ts";

let tmpDir: string;
let scheduler: CronScheduler;
const registeredTools: Map<string, any> = new Map();

function makeMockPi() {
  return {
    registerTool: (def: any) => {
      registeredTools.set(def.name, def);
    },
    registerCommand: () => {},
    on: () => {},
    sendUserMessage: () => {},
  } as any;
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-routines-tools-test-"));
  registeredTools.clear();

  scheduler = new CronScheduler({
    cwd: tmpDir,
    sessionId: "tool-test-sess",
    onFire: () => {},
  });

  const pi = makeMockPi();
  const getScheduler = () => scheduler;
  const getSessionId = () => "tool-test-sess";

  registerCronCreateTool(pi, getScheduler, getSessionId);
  registerCronDeleteTool(pi, getScheduler);
  registerCronListTool(pi, getScheduler);
});

afterEach(() => {
  scheduler.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("cron_create tool", () => {
  it("is registered", () => {
    expect(registeredTools.has("cron_create")).toBe(true);
  });

  it("creates a recurring durable task", async () => {
    const tool = registeredTools.get("cron_create");
    const result = await tool.execute("call-1", {
      name: "test cron",
      schedule: "*/10 * * * *",
      prompt: "do the thing",
    });

    expect(result.content[0].text).toContain("Created recurring durable task");
    expect(result.content[0].text).toContain("test cron");
    expect(result.details.taskId).toBeDefined();

    const tasks = scheduler.getStore().getAllTasks();
    expect(tasks).toHaveLength(1);
    expect(tasks[0].name).toBe("test cron");
    expect(tasks[0].recurring).toBe(true);
    expect(tasks[0].type).toBe("durable");
  });

  it("creates a one-shot session task", async () => {
    const tool = registeredTools.get("cron_create");
    const result = await tool.execute("call-2", {
      name: "once",
      schedule: "0 9 * * *",
      prompt: "once only",
      type: "session",
      recurring: false,
    });

    expect(result.content[0].text).toContain("one-shot");
    expect(result.content[0].text).toContain("session");

    const task = scheduler.getStore().getSessionTasks()[0];
    expect(task.recurring).toBe(false);
    expect(task.type).toBe("session");
    expect(task.sessionId).toBe("tool-test-sess");
  });

  it("rejects invalid cron expression", async () => {
    const tool = registeredTools.get("cron_create");
    const result = await tool.execute("call-3", {
      name: "bad",
      schedule: "not a cron",
      prompt: "nope",
    });

    expect(result.content[0].text).toContain("Invalid cron expression");
    expect(scheduler.getStore().getAllTasks()).toHaveLength(0);
  });

  it("returns scheduler not running when no scheduler", async () => {
    const pi = makeMockPi();
    registerCronCreateTool(pi, () => null, () => "x");
    const tool = registeredTools.get("cron_create");
    const result = await tool.execute("call-4", {
      name: "x",
      schedule: "* * * * *",
      prompt: "x",
    });
    expect(result.content[0].text).toBe("Scheduler is not running.");
  });

  it("respects maxAgeDays parameter", async () => {
    const tool = registeredTools.get("cron_create");
    await tool.execute("call-5", {
      name: "permanent",
      schedule: "*/5 * * * *",
      prompt: "forever",
      maxAgeDays: 0,
    });

    const tasks = scheduler.getStore().getAllTasks();
    expect(tasks[0].maxAgeDays).toBe(0);
  });
});

describe("cron_delete tool", () => {
  it("is registered", () => {
    expect(registeredTools.has("cron_delete")).toBe(true);
  });

  it("deletes an existing task", async () => {
    const store = scheduler.getStore();
    store.addTask({
      id: "del-me",
      name: "deletable",
      schedule: "* * * * *",
      prompt: "bye",
      type: "session",
      createdAt: new Date().toISOString(),
      recurring: true,
      maxAgeDays: 0,
      sessionId: "tool-test-sess",
    });

    const tool = registeredTools.get("cron_delete");
    const result = await tool.execute("call-1", { id: "del-me" });

    expect(result.content[0].text).toContain("Deleted task: deletable");
    expect(store.getTask("del-me")).toBeUndefined();
  });

  it("returns error for nonexistent task", async () => {
    const tool = registeredTools.get("cron_delete");
    const result = await tool.execute("call-2", { id: "nope" });
    expect(result.content[0].text).toContain("Task not found");
  });
});

describe("cron_list tool", () => {
  it("is registered", () => {
    expect(registeredTools.has("cron_list")).toBe(true);
  });

  it("returns empty message when no tasks", async () => {
    const tool = registeredTools.get("cron_list");
    const result = await tool.execute("call-1", {});
    expect(result.content[0].text).toBe("No scheduled tasks.");
    expect(result.details.tasks).toEqual([]);
  });

  it("lists all tasks", async () => {
    const store = scheduler.getStore();
    store.addTask({
      id: "t1",
      name: "task one",
      schedule: "*/5 * * * *",
      prompt: "hello",
      type: "durable",
      createdAt: new Date().toISOString(),
      recurring: true,
      maxAgeDays: 7,
    });
    store.addTask({
      id: "t2",
      name: "task two",
      schedule: "0 9 * * *",
      prompt: "world",
      type: "session",
      createdAt: new Date().toISOString(),
      recurring: false,
      maxAgeDays: 0,
      sessionId: "tool-test-sess",
    });

    const tool = registeredTools.get("cron_list");
    const result = await tool.execute("call-2", {});

    expect(result.content[0].text).toContain("Scheduled tasks (2)");
    expect(result.content[0].text).toContain("task one");
    expect(result.content[0].text).toContain("task two");
    expect(result.details.tasks).toHaveLength(2);
  });

  it("filters by type", async () => {
    const store = scheduler.getStore();
    store.addTask({
      id: "d1",
      name: "durable one",
      schedule: "*/5 * * * *",
      prompt: "d",
      type: "durable",
      createdAt: new Date().toISOString(),
      recurring: true,
      maxAgeDays: 7,
    });
    store.addTask({
      id: "s1",
      name: "session one",
      schedule: "* * * * *",
      prompt: "s",
      type: "session",
      createdAt: new Date().toISOString(),
      recurring: true,
      maxAgeDays: 0,
      sessionId: "tool-test-sess",
    });

    const tool = registeredTools.get("cron_list");

    const durableResult = await tool.execute("call-3", { type: "durable" });
    expect(durableResult.details.tasks).toHaveLength(1);
    expect(durableResult.details.tasks[0].id).toBe("d1");

    const sessionResult = await tool.execute("call-4", { type: "session" });
    expect(sessionResult.details.tasks).toHaveLength(1);
    expect(sessionResult.details.tasks[0].id).toBe("s1");
  });

  it("truncates long prompts in display", async () => {
    const store = scheduler.getStore();
    store.addTask({
      id: "long",
      name: "long prompt task",
      schedule: "* * * * *",
      prompt: "a".repeat(200),
      type: "session",
      createdAt: new Date().toISOString(),
      recurring: true,
      maxAgeDays: 0,
      sessionId: "tool-test-sess",
    });

    const tool = registeredTools.get("cron_list");
    const result = await tool.execute("call-5", {});
    expect(result.content[0].text).toContain("...");
  });
});
