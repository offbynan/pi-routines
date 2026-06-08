import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { CronTasksLock } from "../src/cronTasksLock.ts";

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-routines-lock-test-"));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("CronTasksLock", () => {
  it("acquires lock when no lock file exists", () => {
    const lock = new CronTasksLock(tmpDir, "sess-1");
    expect(lock.tryAcquire()).toBe(true);
    expect(lock.getIsOwner()).toBe(true);

    const lockPath = path.join(tmpDir, ".pi", "scheduled_tasks.lock");
    expect(fs.existsSync(lockPath)).toBe(true);

    const content = JSON.parse(fs.readFileSync(lockPath, "utf-8"));
    expect(content.pid).toBe(process.pid);
    expect(content.sessionId).toBe("sess-1");

    lock.release();
  });

  it("re-acquires own lock", () => {
    const lock = new CronTasksLock(tmpDir, "sess-1");
    expect(lock.tryAcquire()).toBe(true);
    expect(lock.tryAcquire()).toBe(true);
    expect(lock.getIsOwner()).toBe(true);
    lock.release();
  });

  it("releases lock and removes file", () => {
    const lock = new CronTasksLock(tmpDir, "sess-1");
    lock.tryAcquire();
    lock.release();

    expect(lock.getIsOwner()).toBe(false);
    const lockPath = path.join(tmpDir, ".pi", "scheduled_tasks.lock");
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it("blocks acquisition when another live PID holds the lock", () => {
    const lock1 = new CronTasksLock(tmpDir, "sess-1");
    lock1.tryAcquire();

    // Create lock2 with a different session but same PID — simulates same process
    // To truly test blocking, write a lock file with current PID but different session
    const lockPath = path.join(tmpDir, ".pi", "scheduled_tasks.lock");
    fs.writeFileSync(lockPath, JSON.stringify({
      pid: process.pid,
      sessionId: "sess-other",
      acquiredAt: new Date().toISOString(),
    }));

    const lock2 = new CronTasksLock(tmpDir, "sess-2");
    // process.pid is alive, sess-2 != sess-other, so lock2 can't acquire
    expect(lock2.tryAcquire()).toBe(false);
    expect(lock2.getIsOwner()).toBe(false);

    lock1.release();
  });

  it("takes over lock from dead PID", () => {
    const lockPath = path.join(tmpDir, ".pi");
    fs.mkdirSync(lockPath, { recursive: true });
    fs.writeFileSync(path.join(lockPath, "scheduled_tasks.lock"), JSON.stringify({
      pid: 999999999, // almost certainly not running
      sessionId: "dead-sess",
      acquiredAt: new Date().toISOString(),
    }));

    const lock = new CronTasksLock(tmpDir, "sess-new");
    expect(lock.tryAcquire()).toBe(true);
    expect(lock.getIsOwner()).toBe(true);

    const content = JSON.parse(
      fs.readFileSync(path.join(lockPath, "scheduled_tasks.lock"), "utf-8"),
    );
    expect(content.sessionId).toBe("sess-new");

    lock.release();
  });

  it("start() calls onAcquired when lock is free", async () => {
    const lock = new CronTasksLock(tmpDir, "sess-1");
    let acquired = false;
    let lost = false;

    lock.start({
      onAcquired: () => { acquired = true; },
      onLost: () => { lost = true; },
    });

    expect(acquired).toBe(true);
    expect(lost).toBe(false);

    lock.release();
  });

  it("start() does not call onAcquired when lock is held by another", () => {
    const lockPath = path.join(tmpDir, ".pi");
    fs.mkdirSync(lockPath, { recursive: true });
    fs.writeFileSync(path.join(lockPath, "scheduled_tasks.lock"), JSON.stringify({
      pid: process.pid,
      sessionId: "holder",
      acquiredAt: new Date().toISOString(),
    }));

    const lock = new CronTasksLock(tmpDir, "sess-other");
    let acquired = false;

    lock.start({
      onAcquired: () => { acquired = true; },
      onLost: () => {},
    });

    expect(acquired).toBe(false);
    lock.release();
  });

  it("release is idempotent", () => {
    const lock = new CronTasksLock(tmpDir, "sess-1");
    lock.tryAcquire();
    lock.release();
    lock.release(); // should not throw
  });

  it("handles malformed lock file gracefully", () => {
    const lockPath = path.join(tmpDir, ".pi");
    fs.mkdirSync(lockPath, { recursive: true });
    fs.writeFileSync(path.join(lockPath, "scheduled_tasks.lock"), "not json");

    const lock = new CronTasksLock(tmpDir, "sess-1");
    expect(lock.tryAcquire()).toBe(true);
    lock.release();
  });
});
