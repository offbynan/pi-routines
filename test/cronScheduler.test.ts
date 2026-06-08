import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { CronScheduler } from "../src/cronScheduler.ts";
import type { ScheduledTask } from "../src/cronTasks.ts";

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-routines-sched-test-"));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("CronScheduler", () => {
  it("starts and stops without error", () => {
    const scheduler = new CronScheduler({
      cwd: tmpDir,
      sessionId: "test-sess",
      onFire: () => {},
    });

    scheduler.start();
    scheduler.stop();
  });

  it("fires a task whose nextRunAt is in the past", async () => {
    const fired: ScheduledTask[] = [];

    const scheduler = new CronScheduler({
      cwd: tmpDir,
      sessionId: "test-sess",
      onFire: (task) => fired.push(task),
    });

    // Pre-seed a task that's already due
    const store = scheduler.getStore();
    store.addTask({
      id: "due-task",
      name: "due task",
      schedule: "* * * * *",
      prompt: "fire me",
      type: "session",
      createdAt: new Date().toISOString(),
      recurring: true,
      maxAgeDays: 0,
      nextRunAt: new Date(Date.now() - 5000).toISOString(),
      sessionId: "test-sess",
    });

    scheduler.start();

    // Wait for at least one tick (1s poll interval + buffer)
    await new Promise((r) => setTimeout(r, 1500));

    scheduler.stop();

    expect(fired.length).toBeGreaterThanOrEqual(1);
    expect(fired[0].id).toBe("due-task");
  });

  it("does not fire a task whose nextRunAt is in the future", async () => {
    const fired: ScheduledTask[] = [];

    const scheduler = new CronScheduler({
      cwd: tmpDir,
      sessionId: "test-sess",
      onFire: (task) => fired.push(task),
    });

    const store = scheduler.getStore();
    store.addTask({
      id: "future-task",
      name: "future task",
      schedule: "0 0 1 1 *",
      prompt: "don't fire me",
      type: "session",
      createdAt: new Date().toISOString(),
      recurring: true,
      maxAgeDays: 0,
      nextRunAt: new Date(Date.now() + 3_600_000).toISOString(),
      sessionId: "test-sess",
    });

    scheduler.start();
    await new Promise((r) => setTimeout(r, 1500));
    scheduler.stop();

    expect(fired).toHaveLength(0);
  });

  it("removes one-shot task after firing", async () => {
    const scheduler = new CronScheduler({
      cwd: tmpDir,
      sessionId: "test-sess",
      onFire: () => {},
    });

    const store = scheduler.getStore();
    store.addTask({
      id: "oneshot",
      name: "one-shot",
      schedule: "* * * * *",
      prompt: "once",
      type: "session",
      createdAt: new Date().toISOString(),
      recurring: false,
      maxAgeDays: 0,
      nextRunAt: new Date(Date.now() - 5000).toISOString(),
      sessionId: "test-sess",
    });

    scheduler.start();
    await new Promise((r) => setTimeout(r, 1500));
    scheduler.stop();

    expect(store.getTask("oneshot")).toBeUndefined();
  });

  it("updates nextRunAt for recurring task after firing", async () => {
    const scheduler = new CronScheduler({
      cwd: tmpDir,
      sessionId: "test-sess",
      onFire: () => {},
    });

    // Use a durable task so stop()'s cleanupSession doesn't remove it
    const store = scheduler.getStore();
    store.addTask({
      id: "recur",
      name: "recurring",
      schedule: "* * * * *",
      prompt: "repeat",
      type: "durable",
      createdAt: new Date().toISOString(),
      recurring: true,
      maxAgeDays: 0,
      nextRunAt: new Date(Date.now() - 5000).toISOString(),
    });

    scheduler.start();
    await new Promise((r) => setTimeout(r, 1500));
    scheduler.stop();

    const task = store.getTask("recur");
    expect(task).toBeDefined();
    expect(task!.lastRunAt).toBeDefined();
    expect(task!.nextRunAt).toBeDefined();
    expect(new Date(task!.nextRunAt!).getTime()).toBeGreaterThan(Date.now() - 5000);
  });

  it("calls onMissedTasks for past-due one-shot durable tasks on startup", () => {
    const missedCalls: ScheduledTask[][] = [];

    // Pre-seed a missed task on disk
    const piDir = path.join(tmpDir, ".pi");
    fs.mkdirSync(piDir, { recursive: true });
    fs.writeFileSync(
      path.join(piDir, "scheduled_tasks.json"),
      JSON.stringify({
        version: 1,
        tasks: [
          {
            id: "missed-1",
            name: "missed task",
            schedule: "0 9 * * *",
            prompt: "was missed",
            type: "durable",
            createdAt: new Date(Date.now() - 86_400_000).toISOString(),
            recurring: false,
            maxAgeDays: 0,
            nextRunAt: new Date(Date.now() - 3600_000).toISOString(),
          },
        ],
      }),
    );

    const scheduler = new CronScheduler({
      cwd: tmpDir,
      sessionId: "test-sess",
      onFire: () => {},
      onMissedTasks: (tasks) => missedCalls.push(tasks),
    });

    scheduler.start();
    scheduler.stop();

    expect(missedCalls).toHaveLength(1);
    expect(missedCalls[0]).toHaveLength(1);
    expect(missedCalls[0][0].id).toBe("missed-1");
  });

  it("prunes expired recurring tasks on startup", () => {
    const piDir = path.join(tmpDir, ".pi");
    fs.mkdirSync(piDir, { recursive: true });
    fs.writeFileSync(
      path.join(piDir, "scheduled_tasks.json"),
      JSON.stringify({
        version: 1,
        tasks: [
          {
            id: "expired",
            name: "expired task",
            schedule: "*/5 * * * *",
            prompt: "expired",
            type: "durable",
            createdAt: new Date(Date.now() - 10 * 86_400_000).toISOString(),
            recurring: true,
            maxAgeDays: 7,
          },
          {
            id: "fresh",
            name: "fresh task",
            schedule: "*/5 * * * *",
            prompt: "fresh",
            type: "durable",
            createdAt: new Date().toISOString(),
            recurring: true,
            maxAgeDays: 7,
          },
        ],
      }),
    );

    const scheduler = new CronScheduler({
      cwd: tmpDir,
      sessionId: "test-sess",
      onFire: () => {},
    });

    scheduler.start();
    scheduler.stop();

    const store = scheduler.getStore();
    expect(store.getTask("expired")).toBeUndefined();
    expect(store.getTask("fresh")).toBeDefined();
  });

  it("calls onError when onFire throws", async () => {
    const errors: Error[] = [];

    const scheduler = new CronScheduler({
      cwd: tmpDir,
      sessionId: "test-sess",
      onFire: () => { throw new Error("boom"); },
      onError: (err) => errors.push(err),
    });

    const store = scheduler.getStore();
    store.addTask({
      id: "err-task",
      name: "error task",
      schedule: "* * * * *",
      prompt: "explode",
      type: "session",
      createdAt: new Date().toISOString(),
      recurring: false,
      maxAgeDays: 0,
      nextRunAt: new Date(Date.now() - 5000).toISOString(),
      sessionId: "test-sess",
    });

    scheduler.start();
    await new Promise((r) => setTimeout(r, 1500));
    scheduler.stop();

    expect(errors.length).toBeGreaterThanOrEqual(1);
    expect(errors[0].message).toBe("boom");
  });

  it("cleanups session tasks on stop", () => {
    const scheduler = new CronScheduler({
      cwd: tmpDir,
      sessionId: "test-sess",
      onFire: () => {},
    });

    const store = scheduler.getStore();
    store.addTask({
      id: "sess-task",
      name: "session task",
      schedule: "* * * * *",
      prompt: "hi",
      type: "session",
      createdAt: new Date().toISOString(),
      recurring: true,
      maxAgeDays: 0,
      nextRunAt: new Date(Date.now() + 60_000).toISOString(),
      sessionId: "test-sess",
    });

    scheduler.start();
    scheduler.stop();

    expect(store.getTask("sess-task")).toBeUndefined();
  });

  it("start is idempotent", () => {
    const scheduler = new CronScheduler({
      cwd: tmpDir,
      sessionId: "test-sess",
      onFire: () => {},
    });

    scheduler.start();
    scheduler.start(); // second call should be no-op
    scheduler.stop();
  });

  it("stop is idempotent", () => {
    const scheduler = new CronScheduler({
      cwd: tmpDir,
      sessionId: "test-sess",
      onFire: () => {},
    });

    scheduler.start();
    scheduler.stop();
    scheduler.stop(); // second call should be no-op
  });
});
