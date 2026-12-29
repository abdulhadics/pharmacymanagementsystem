/**
 * Runs once when the server starts. Starts the backup scheduler (FR-SYS-01, FR-SYS-05).
 * The schedule lives inside the app, so there is nothing extra to set up in Windows.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.DISABLE_SCHEDULER === "1") return;
  const { startScheduler } = await import("./server/scheduler");
  startScheduler();
}
