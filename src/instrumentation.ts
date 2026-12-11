/**
 * Server start: resume the EduQA runs that were running (their plan and progress live in data/eduqa/runs) and
 * start the watcher of new publications on eduqa.pt (src/lib/eduqa/sync.ts; EDUQA_SYNC=off turns it off).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && !process.env.JEST_WORKER_ID) {
    const { startQueue } = await import("@/lib/pipelineQueue");
    startQueue();
    const { startRunner } = await import("@/lib/eduqa/run");
    startRunner();
    const { startSyncScheduler } = await import("@/lib/eduqa/sync");
    startSyncScheduler();
  }
}
