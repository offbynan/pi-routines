# Changelog

## 0.1.1

- Scheduler lifecycle logs (lock acquired/lost, task pruning, task firing) are now silent by default. Set `PI_ROUTINES_DEBUG` to re-enable them. Previously these printed to the terminal on every session that acquired the scheduler lock.

## 0.1.0

- Initial release: cron scheduling for pi (durable + session tasks, cross-session lock, jitter, `cron_create` / `cron_delete` / `cron_list` tools, `/loop` command).
