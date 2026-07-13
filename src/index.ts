/**
 * pi-routines — Pi extension entry point.
 *
 * Wires the cron scheduler to pi's session lifecycle:
 * - session_start: create scheduler, start lock/polling/watcher
 * - session_shutdown: stop scheduler, release lock, cleanup session tasks
 * - onFire: send the task's prompt as a user message via pi.sendUserMessage
 */

import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { CronScheduler } from "./cronScheduler.ts";
import { registerCronCreateTool } from "./tools/cronCreate.ts";
import { registerCronDeleteTool } from "./tools/cronDelete.ts";
import { registerCronListTool } from "./tools/cronList.ts";
import { registerLoopCommand } from "./commands/loop.ts";

const extension: ExtensionFactory = (pi: ExtensionAPI) => {
  let scheduler: CronScheduler | null = null;
  let sessionId = `session_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const getScheduler = () => scheduler;
  const getSessionId = () => sessionId;

  // Register tools
  registerCronCreateTool(pi, getScheduler, getSessionId);
  registerCronDeleteTool(pi, getScheduler);
  registerCronListTool(pi, getScheduler);

  // Register commands
  registerLoopCommand(pi, getScheduler, getSessionId);

  pi.on("session_start", (_event, ctx) => {
    // Stop any existing scheduler before reevaluating the replacement session.
    if (scheduler) {
      scheduler.stop();
      scheduler = null;
    }

    // Scheduled task files contain project-controlled prompts. Never discover,
    // read, or execute them until Pi has trusted the current project.
    if (!ctx.isProjectTrusted()) return;

    sessionId = `session_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    scheduler = new CronScheduler({
      cwd: ctx.cwd,
      sessionId,
      onFire: (task) => {
        const message = [
          `[Scheduled task fired: ${task.name}]`,
          "",
          task.prompt,
        ].join("\n");

        pi.sendUserMessage(message);
      },
      onMissedTasks: (tasks) => {
        if (tasks.length === 0) return;

        const summary = tasks
          .map(
            (t) =>
              `- ${t.name}: was scheduled for ${t.nextRunAt ? new Date(t.nextRunAt).toLocaleString() : "unknown"}`,
          )
          .join("\n");

        const message = [
          `[Missed scheduled tasks detected]`,
          "",
          `The following one-shot tasks were scheduled while no pi session was running:`,
          summary,
          "",
          `Should I execute them now? Reply with the task names to run, or "skip" to dismiss.`,
        ].join("\n");

        pi.sendUserMessage(message);
      },
      onError: (err) => {
        console.error("[pi-routines] Scheduler error:", err.message);
      },
    });

    scheduler.start();
  });

  pi.on("session_shutdown", () => {
    if (scheduler) {
      scheduler.stop();
      scheduler = null;
    }
  });
};

export default extension;
