import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { CronTaskStore, type ScheduledTask } from "../src/cronTasks.ts";

let tmpDir: string;
let store: CronTaskStore;

function makeTask(overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  return {
    id: `task_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: "test task",
    schedule: "*/5 * * * *",
    prompt: "do something",
    type: "durable",
    createdAt: new Date().toISOString(),
    recurring: true,
    maxAgeDays: 7,
    ...overrides,
  };
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-routines-test-"));
  store = new CronTaskStore(tmpDir);
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("CronTaskStore", () => {
  describe("durable tasks", () => {
    it("adds and retrieves a durable task", () => {
      const task = makeTask({ id: "t1", type: "durable" });
      store.addTask(task);

      const retrieved = store.getTask("t1");
      expect(retrieved).toBeDefined();
      expect(retrieved!.name).toBe("test task");
    });

    it("persists durable tasks to disk", () => {
      const task = makeTask({ id: "t1", type: "durable" });
      store.addTask(task);

      const filePath = store.getTasksFilePath();
      expect(fs.existsSync(filePath)).toBe(true);

      const raw = JSON.parse(fs.readFileSync(filePath, "utf-8"));
      expect(raw.version).toBe(1);
      expect(raw.tasks).toHaveLength(1);
      expect(raw.tasks[0].id).toBe("t1");
    });

    it("removes a durable task", () => {
      const task = makeTask({ id: "t1", type: "durable" });
      store.addTask(task);

      const removed = store.removeTask("t1");
      expect(removed).toBe(true);
      expect(store.getTask("t1")).toBeUndefined();

      const raw = JSON.parse(fs.readFileSync(store.getTasksFilePath(), "utf-8"));
      expect(raw.tasks).toHaveLength(0);
    });

    it("updates a durable task", () => {
      const task = makeTask({ id: "t1", type: "durable" });
      store.addTask(task);

      store.updateTask("t1", { name: "updated name" });
      expect(store.getTask("t1")!.name).toBe("updated name");
    });

    it("survives re-instantiation (reads from disk)", () => {
      const task = makeTask({ id: "t1", type: "durable" });
      store.addTask(task);

      const store2 = new CronTaskStore(tmpDir);
      expect(store2.getTask("t1")).toBeDefined();
      expect(store2.getDurableTasks()).toHaveLength(1);
    });
  });

  describe("session tasks", () => {
    it("adds and retrieves a session task", () => {
      const task = makeTask({ id: "s1", type: "session" });
      store.addTask(task);

      expect(store.getTask("s1")).toBeDefined();
      expect(store.getSessionTasks()).toHaveLength(1);
    });

    it("does not persist session tasks to disk", () => {
      const task = makeTask({ id: "s1", type: "session" });
      store.addTask(task);

      expect(fs.existsSync(store.getTasksFilePath())).toBe(false);
    });

    it("removes a session task", () => {
      const task = makeTask({ id: "s1", type: "session" });
      store.addTask(task);

      expect(store.removeTask("s1")).toBe(true);
      expect(store.getTask("s1")).toBeUndefined();
    });

    it("updates a session task", () => {
      const task = makeTask({ id: "s1", type: "session" });
      store.addTask(task);

      store.updateTask("s1", { prompt: "new prompt" });
      expect(store.getTask("s1")!.prompt).toBe("new prompt");
    });

    it("cleanupSession removes only that session's tasks", () => {
      store.addTask(makeTask({ id: "s1", type: "session", sessionId: "sess-a" }));
      store.addTask(makeTask({ id: "s2", type: "session", sessionId: "sess-b" }));

      store.cleanupSession("sess-a");
      expect(store.getTask("s1")).toBeUndefined();
      expect(store.getTask("s2")).toBeDefined();
    });
  });

  describe("getAllTasks", () => {
    it("returns both durable and session tasks", () => {
      store.addTask(makeTask({ id: "d1", type: "durable" }));
      store.addTask(makeTask({ id: "s1", type: "session" }));

      const all = store.getAllTasks();
      expect(all).toHaveLength(2);
      expect(all.map((t) => t.id).sort()).toEqual(["d1", "s1"]);
    });
  });

  describe("removeTask", () => {
    it("returns false for nonexistent task", () => {
      expect(store.removeTask("nonexistent")).toBe(false);
    });
  });

  describe("updateTask", () => {
    it("returns false for nonexistent task", () => {
      expect(store.updateTask("nonexistent", { name: "x" })).toBe(false);
    });
  });

  describe("generateId", () => {
    it("generates unique ids", () => {
      const ids = new Set(Array.from({ length: 100 }, () => store.generateId()));
      expect(ids.size).toBe(100);
    });

    it("ids start with task_", () => {
      expect(store.generateId()).toMatch(/^task_/);
    });
  });

  describe("getMissedTasks", () => {
    it("returns non-recurring durable tasks with nextRunAt in the past", () => {
      const past = new Date(Date.now() - 60_000).toISOString();
      store.addTask(
        makeTask({
          id: "missed1",
          type: "durable",
          recurring: false,
          nextRunAt: past,
        }),
      );
      store.addTask(
        makeTask({
          id: "notmissed",
          type: "durable",
          recurring: true,
          nextRunAt: past,
        }),
      );

      const missed = store.getMissedTasks();
      expect(missed).toHaveLength(1);
      expect(missed[0].id).toBe("missed1");
    });

    it("ignores tasks without nextRunAt", () => {
      store.addTask(
        makeTask({ id: "no-next", type: "durable", recurring: false }),
      );
      expect(store.getMissedTasks()).toHaveLength(0);
    });

    it("ignores future tasks", () => {
      const future = new Date(Date.now() + 3_600_000).toISOString();
      store.addTask(
        makeTask({
          id: "future",
          type: "durable",
          recurring: false,
          nextRunAt: future,
        }),
      );
      expect(store.getMissedTasks()).toHaveLength(0);
    });
  });

  describe("pruneExpired", () => {
    it("prunes recurring tasks older than maxAgeDays", () => {
      const eightDaysAgo = new Date(Date.now() - 8 * 86_400_000).toISOString();
      store.addTask(
        makeTask({
          id: "old",
          type: "durable",
          recurring: true,
          maxAgeDays: 7,
          createdAt: eightDaysAgo,
        }),
      );

      const pruned = store.pruneExpired();
      expect(pruned).toHaveLength(1);
      expect(pruned[0].id).toBe("old");
      expect(store.getTask("old")).toBeUndefined();
    });

    it("does not prune permanent tasks (maxAgeDays=0)", () => {
      const old = new Date(Date.now() - 30 * 86_400_000).toISOString();
      store.addTask(
        makeTask({
          id: "perm",
          type: "durable",
          recurring: true,
          maxAgeDays: 0,
          createdAt: old,
        }),
      );

      const pruned = store.pruneExpired();
      expect(pruned).toHaveLength(0);
      expect(store.getTask("perm")).toBeDefined();
    });

    it("does not prune non-recurring tasks", () => {
      const old = new Date(Date.now() - 30 * 86_400_000).toISOString();
      store.addTask(
        makeTask({
          id: "oneshot",
          type: "durable",
          recurring: false,
          maxAgeDays: 7,
          createdAt: old,
        }),
      );

      expect(store.pruneExpired()).toHaveLength(0);
    });

    it("uses lastRunAt as reference when available", () => {
      const longAgo = new Date(Date.now() - 30 * 86_400_000).toISOString();
      const recent = new Date(Date.now() - 1 * 86_400_000).toISOString();
      store.addTask(
        makeTask({
          id: "recent-run",
          type: "durable",
          recurring: true,
          maxAgeDays: 7,
          createdAt: longAgo,
          lastRunAt: recent,
        }),
      );

      expect(store.pruneExpired()).toHaveLength(0);
    });
  });

  describe("refreshNextRun", () => {
    it("sets nextRunAt based on cron schedule", () => {
      store.addTask(makeTask({ id: "r1", type: "durable", schedule: "*/5 * * * *" }));
      store.refreshNextRun("r1", new Date("2025-01-15T10:00:00Z"));

      const task = store.getTask("r1")!;
      expect(task.nextRunAt).toBeDefined();
      expect(new Date(task.nextRunAt!).toISOString()).toBe("2025-01-15T10:05:00.000Z");
    });

    it("no-ops for nonexistent task", () => {
      store.refreshNextRun("nonexistent"); // should not throw
    });
  });

  describe("reloadFromDisk", () => {
    it("calls onFileChanged callback", () => {
      let called = false;
      store.setOnFileChanged(() => { called = true; });
      store.reloadFromDisk();
      expect(called).toBe(true);
    });
  });

  describe("malformed file handling", () => {
    it("returns empty tasks for malformed JSON", () => {
      const dir = path.join(tmpDir, ".pi");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "scheduled_tasks.json"), "not json", "utf-8");

      expect(store.getDurableTasks()).toEqual([]);
    });

    it("returns empty tasks for wrong schema", () => {
      const dir = path.join(tmpDir, ".pi");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, "scheduled_tasks.json"),
        JSON.stringify({ version: 2, data: [] }),
        "utf-8",
      );

      expect(store.getDurableTasks()).toEqual([]);
    });
  });
});
