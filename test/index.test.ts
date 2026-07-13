import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const schedulerInstances: Array<{
  options: any;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}> = [];
const piToolRegistrations = new Map<string, any>();

vi.mock("../src/cronScheduler.ts", () => ({
  CronScheduler: class {
    options: any;
    start = vi.fn();
    stop = vi.fn();

    constructor(options: any) {
      this.options = options;
      schedulerInstances.push(this);
    }
  },
}));

import extension from "../src/index.ts";

type Handler = (event: any, ctx: any) => unknown;

function setupExtension() {
  const handlers = new Map<string, Handler>();
  const sentMessages: string[] = [];
  const pi = {
    on: vi.fn((event: string, handler: Handler) => handlers.set(event, handler)),
    registerTool: vi.fn((tool: any) => piToolRegistrations.set(tool.name, tool)),
    registerCommand: vi.fn(),
    sendUserMessage: vi.fn((message: string) => sentMessages.push(message)),
  };

  extension(pi as any);
  return { handlers, sentMessages };
}

function startContext(cwd: string, trusted: boolean) {
  return {
    cwd,
    isProjectTrusted: vi.fn(() => trusted),
  };
}

beforeEach(() => {
  schedulerInstances.length = 0;
  piToolRegistrations.clear();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("extension trust lifecycle", () => {
  it("does not construct a scheduler for an untrusted project", () => {
    const { handlers, sentMessages } = setupExtension();
    const ctx = startContext("/untrusted", false);

    handlers.get("session_start")?.({ reason: "startup" }, ctx);

    expect(ctx.isProjectTrusted).toHaveBeenCalledOnce();
    expect(schedulerInstances).toHaveLength(0);
    expect(sentMessages).toEqual([]);
  });

  it("starts a scheduler for a trusted project and delivers fired prompts", () => {
    const { handlers, sentMessages } = setupExtension();
    const ctx = startContext("/trusted", true);

    handlers.get("session_start")?.({ reason: "startup" }, ctx);

    expect(schedulerInstances).toHaveLength(1);
    const instance = schedulerInstances[0];
    expect(instance.options.cwd).toBe("/trusted");
    expect(instance.start).toHaveBeenCalledOnce();

    instance.options.onFire({ name: "check build", prompt: "run tests" });
    expect(sentMessages).toEqual([
      "[Scheduled task fired: check build]\n\nrun tests",
    ]);
  });

  it("stops the trusted scheduler and blocks tools after an untrusted reload", async () => {
    const { handlers } = setupExtension();

    handlers.get("session_start")?.(
      { reason: "startup" },
      startContext("/trusted", true),
    );
    const previous = schedulerInstances[0];

    handlers.get("session_start")?.(
      { reason: "reload" },
      startContext("/untrusted", false),
    );

    expect(previous.stop).toHaveBeenCalledOnce();
    expect(schedulerInstances).toHaveLength(1);

    const registeredTool = (piToolRegistrations.get("cron_list") as any);
    const result = await registeredTool.execute("call-1", {});
    expect(result.content[0].text).toBe("Scheduler is not running.");
  });

  it("discovers the replacement cwd after trust changes", () => {
    const { handlers } = setupExtension();

    handlers.get("session_start")?.(
      { reason: "startup" },
      startContext("/untrusted", false),
    );
    handlers.get("session_start")?.(
      { reason: "resume" },
      startContext("/replacement", true),
    );

    expect(schedulerInstances).toHaveLength(1);
    expect(schedulerInstances[0].options.cwd).toBe("/replacement");
    expect(schedulerInstances[0].start).toHaveBeenCalledOnce();
  });

  it("stops the active scheduler on shutdown", () => {
    const { handlers } = setupExtension();
    handlers.get("session_start")?.(
      { reason: "startup" },
      startContext("/trusted", true),
    );
    const active = schedulerInstances[0];

    handlers.get("session_shutdown")?.({ reason: "quit" }, {});

    expect(active.stop).toHaveBeenCalledOnce();
  });
});
