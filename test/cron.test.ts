import { describe, it, expect } from "vitest";
import {
  parseCron,
  computeNextCronRun,
  parseInterval,
  intervalToCron,
} from "../src/cron.ts";

describe("parseCron", () => {
  it("parses a simple 5-field expression", () => {
    const fields = parseCron("*/5 * * * *");
    expect(fields.second).toEqual([0]);
    expect(fields.minute).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);
    expect(fields.hour.length).toBe(24);
    expect(fields.dayOfMonth.length).toBe(31);
    expect(fields.month.length).toBe(12);
    expect(fields.dayOfWeek.length).toBe(8); // 0-7 deduped with 7→0
  });

  it("parses exact values", () => {
    const fields = parseCron("30 9 * * *");
    expect(fields.minute).toEqual([30]);
    expect(fields.hour).toEqual([9]);
  });

  it("parses ranges", () => {
    const fields = parseCron("0 9-17 * * *");
    expect(fields.hour).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
  });

  it("parses comma-separated values", () => {
    const fields = parseCron("0,15,30,45 * * * *");
    expect(fields.minute).toEqual([0, 15, 30, 45]);
  });

  it("parses range with step", () => {
    const fields = parseCron("0-30/10 * * * *");
    expect(fields.minute).toEqual([0, 10, 20, 30]);
  });

  it("parses day-of-week names", () => {
    const fields = parseCron("0 9 * * mon-fri");
    expect(fields.dayOfWeek).toEqual([1, 2, 3, 4, 5]);
  });

  it("parses month names", () => {
    const fields = parseCron("0 0 1 jan,jun,dec *");
    expect(fields.month).toEqual([1, 6, 12]);
  });

  it("parses 6-field expression with seconds", () => {
    const fields = parseCron("30 */5 * * * *");
    expect(fields.second).toEqual([30]);
    expect(fields.minute).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);
  });

  it("normalizes day-of-week 7 to 0 (Sunday)", () => {
    const fields = parseCron("0 0 * * 7");
    expect(fields.dayOfWeek).toContain(0);
  });

  it("throws on wrong number of fields", () => {
    expect(() => parseCron("* *")).toThrow("expected 5 or 6 fields");
  });

  it("throws on out-of-range values", () => {
    expect(() => parseCron("60 * * * *")).toThrow();
    expect(() => parseCron("* 25 * * *")).toThrow();
    expect(() => parseCron("* * 0 * *")).toThrow();
    expect(() => parseCron("* * * 13 *")).toThrow();
  });

  it("throws on step of 0", () => {
    expect(() => parseCron("*/0 * * * *")).toThrow("Invalid step");
  });
});

describe("computeNextCronRun", () => {
  it("computes next minute for every-minute cron", () => {
    const after = new Date("2025-01-15T10:30:00Z");
    const next = computeNextCronRun("* * * * *", after);
    expect(next).not.toBeNull();
    expect(next!.toISOString()).toBe("2025-01-15T10:31:00.000Z");
  });

  it("computes next 5-minute mark", () => {
    const after = new Date("2025-01-15T10:32:00Z");
    const next = computeNextCronRun("*/5 * * * *", after);
    expect(next).not.toBeNull();
    expect(next!.toISOString()).toBe("2025-01-15T10:35:00.000Z");
  });

  it("computes next day when hour has passed", () => {
    const after = new Date("2025-01-15T18:00:00Z");
    const next = computeNextCronRun("0 9 * * *", after);
    expect(next).not.toBeNull();
    expect(next!.getDate()).toBe(16);
    expect(next!.getHours()).toBe(9);
  });

  it("computes next matching day-of-week", () => {
    // 2025-01-15 is a Wednesday
    const after = new Date("2025-01-15T10:00:00Z");
    const next = computeNextCronRun("0 9 * * mon", after);
    expect(next).not.toBeNull();
    // Next Monday is Jan 20
    expect(next!.getDate()).toBe(20);
    expect(next!.getDay()).toBe(1); // Monday
  });

  it("computes next matching month", () => {
    const after = new Date("2025-03-15T00:00:00Z");
    const next = computeNextCronRun("0 0 1 jun *", after);
    expect(next).not.toBeNull();
    expect(next!.getMonth()).toBe(5); // June
    expect(next!.getDate()).toBe(1);
  });

  it("wraps to next year if needed", () => {
    const after = new Date("2025-12-31T23:59:00Z");
    const next = computeNextCronRun("0 0 1 jan *", after);
    expect(next).not.toBeNull();
    expect(next!.getFullYear()).toBe(2026);
    expect(next!.getMonth()).toBe(0);
  });

  it("handles 6-field (with seconds)", () => {
    const after = new Date("2025-01-15T10:30:00Z");
    const next = computeNextCronRun("30 * * * * *", after);
    expect(next).not.toBeNull();
    expect(next!.getSeconds()).toBe(30);
  });

  it("returns a time strictly after the given time", () => {
    const after = new Date("2025-01-15T10:30:00Z");
    const next = computeNextCronRun("30 * * * *", after);
    expect(next).not.toBeNull();
    expect(next!.getTime()).toBeGreaterThan(after.getTime());
  });
});

describe("parseInterval", () => {
  it("parses seconds", () => {
    expect(parseInterval("30s")).toBe(30_000);
    expect(parseInterval("5sec")).toBe(5_000);
    expect(parseInterval("1second")).toBe(1_000);
    expect(parseInterval("10seconds")).toBe(10_000);
  });

  it("parses minutes", () => {
    expect(parseInterval("5m")).toBe(300_000);
    expect(parseInterval("1min")).toBe(60_000);
    expect(parseInterval("30minutes")).toBe(1_800_000);
  });

  it("parses hours", () => {
    expect(parseInterval("1h")).toBe(3_600_000);
    expect(parseInterval("2hr")).toBe(7_200_000);
    expect(parseInterval("24hours")).toBe(86_400_000);
  });

  it("parses days", () => {
    expect(parseInterval("1d")).toBe(86_400_000);
    expect(parseInterval("7days")).toBe(604_800_000);
  });

  it("returns null for invalid input", () => {
    expect(parseInterval("abc")).toBeNull();
    expect(parseInterval("")).toBeNull();
    expect(parseInterval("5x")).toBeNull();
    expect(parseInterval("m5")).toBeNull();
  });
});

describe("intervalToCron", () => {
  it("converts minute intervals", () => {
    expect(intervalToCron(5 * 60_000)).toBe("*/5 * * * *");
    expect(intervalToCron(15 * 60_000)).toBe("*/15 * * * *");
    expect(intervalToCron(30 * 60_000)).toBe("*/30 * * * *");
  });

  it("converts hour intervals", () => {
    expect(intervalToCron(60 * 60_000)).toBe("0 */1 * * *");
    expect(intervalToCron(2 * 60 * 60_000)).toBe("0 */2 * * *");
  });

  it("returns null for sub-minute intervals", () => {
    expect(intervalToCron(500)).toBeNull();
  });
});
