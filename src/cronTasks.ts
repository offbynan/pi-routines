/**
 * Task storage layer for scheduled tasks.
 * Port of Claude Code's src/utils/cronTasks.ts.
 *
 * Durable tasks are persisted in .pi/scheduled_tasks.json.
 * Session tasks are held in memory and die with the process.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { computeNextCronRun } from "./cron.ts";

export type TaskType = "durable" | "session";

export interface ScheduledTask {
  id: string;
  name: string;
  schedule: string; // cron expression
  prompt: string; // message to send when fired
  type: TaskType;
  createdAt: string; // ISO timestamp
  lastRunAt?: string;
  nextRunAt?: string;
  recurring: boolean;
  /** If recurring, auto-expire after this many days of inactivity (default 7, 0 = permanent) */
  maxAgeDays: number;
  /** Session ID that created this task (for session-scoped cleanup) */
  sessionId?: string;
}

interface DurableTaskFile {
  version: 1;
  tasks: ScheduledTask[];
}

export class CronTaskStore {
  private sessionTasks: Map<string, ScheduledTask> = new Map();
  private cwd: string;
  private tasksFilePath: string;
  private onFileChanged?: () => void;

  constructor(cwd: string) {
    this.cwd = cwd;
    this.tasksFilePath = path.join(cwd, ".pi", "scheduled_tasks.json");
  }

  setOnFileChanged(cb: () => void): void {
    this.onFileChanged = cb;
  }

  getTasksFilePath(): string {
    return this.tasksFilePath;
  }

  private ensureDir(): void {
    const dir = path.dirname(this.tasksFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  private readDurableFile(): DurableTaskFile {
    try {
      const raw = fs.readFileSync(this.tasksFilePath, "utf-8");
      const parsed = JSON.parse(raw);
      if (parsed && parsed.version === 1 && Array.isArray(parsed.tasks)) {
        return parsed as DurableTaskFile;
      }
    } catch {
      // File doesn't exist or is malformed
    }
    return { version: 1, tasks: [] };
  }

  private writeDurableFile(data: DurableTaskFile): void {
    this.ensureDir();
    fs.writeFileSync(this.tasksFilePath, JSON.stringify(data, null, 2), "utf-8");
  }

  generateId(): string {
    return `task_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  addTask(task: ScheduledTask): void {
    if (task.type === "session") {
      this.sessionTasks.set(task.id, task);
    } else {
      const file = this.readDurableFile();
      file.tasks.push(task);
      this.writeDurableFile(file);
    }
  }

  removeTask(taskId: string): boolean {
    if (this.sessionTasks.has(taskId)) {
      this.sessionTasks.delete(taskId);
      return true;
    }

    const file = this.readDurableFile();
    const before = file.tasks.length;
    file.tasks = file.tasks.filter((t) => t.id !== taskId);
    if (file.tasks.length < before) {
      this.writeDurableFile(file);
      return true;
    }
    return false;
  }

  getTask(taskId: string): ScheduledTask | undefined {
    const session = this.sessionTasks.get(taskId);
    if (session) return session;

    const file = this.readDurableFile();
    return file.tasks.find((t) => t.id === taskId);
  }

  getAllTasks(): ScheduledTask[] {
    const file = this.readDurableFile();
    return [...file.tasks, ...this.sessionTasks.values()];
  }

  getDurableTasks(): ScheduledTask[] {
    return this.readDurableFile().tasks;
  }

  getSessionTasks(): ScheduledTask[] {
    return [...this.sessionTasks.values()];
  }

  updateTask(taskId: string, updates: Partial<ScheduledTask>): boolean {
    const sessionTask = this.sessionTasks.get(taskId);
    if (sessionTask) {
      Object.assign(sessionTask, updates);
      return true;
    }

    const file = this.readDurableFile();
    const task = file.tasks.find((t) => t.id === taskId);
    if (task) {
      Object.assign(task, updates);
      this.writeDurableFile(file);
      return true;
    }
    return false;
  }

  /**
   * Recompute nextRunAt for a task based on its cron schedule.
   */
  refreshNextRun(taskId: string, after: Date = new Date()): void {
    const task = this.getTask(taskId);
    if (!task) return;

    const next = computeNextCronRun(task.schedule, after);
    this.updateTask(taskId, {
      nextRunAt: next ? next.toISOString() : undefined,
    });
  }

  /**
   * Reload durable tasks from disk (called when chokidar detects a file change).
   */
  reloadFromDisk(): void {
    this.onFileChanged?.();
  }

  /**
   * Get missed one-shot tasks — durable non-recurring tasks whose nextRunAt is in the past.
   */
  getMissedTasks(): ScheduledTask[] {
    const now = new Date();
    return this.getDurableTasks().filter((t) => {
      if (t.recurring) return false;
      if (!t.nextRunAt) return false;
      return new Date(t.nextRunAt) < now;
    });
  }

  /**
   * Remove expired recurring tasks (older than maxAgeDays without a run).
   */
  pruneExpired(): ScheduledTask[] {
    const now = Date.now();
    const file = this.readDurableFile();
    const pruned: ScheduledTask[] = [];

    file.tasks = file.tasks.filter((t) => {
      if (!t.recurring || t.maxAgeDays === 0) return true;

      const refTime = t.lastRunAt
        ? new Date(t.lastRunAt).getTime()
        : new Date(t.createdAt).getTime();
      const age = (now - refTime) / (1000 * 60 * 60 * 24);

      if (age > t.maxAgeDays) {
        pruned.push(t);
        return false;
      }
      return true;
    });

    if (pruned.length > 0) {
      this.writeDurableFile(file);
    }
    return pruned;
  }

  /**
   * Remove all session tasks for a specific session.
   */
  cleanupSession(sessionId: string): void {
    for (const [id, task] of this.sessionTasks) {
      if (task.sessionId === sessionId) {
        this.sessionTasks.delete(id);
      }
    }
  }
}
