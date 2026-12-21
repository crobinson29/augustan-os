/**
 * The "Updating" screen shown while a new version goes live.
 *
 * When the live site starts building a new version, scripts/vercel-build.mjs signs
 * everyone out and turns on the flag in the `app_maintenance` table, recording the new
 * version's commit. Until that version is serving, every request gets the Updating page.
 * The new version recognises its own commit and turns the flag off. A flag older than
 * MAINTENANCE_MAX_MS is ignored, so a stuck build can never lock everyone out for long.
 *
 * Pure: no database here, so it can be tested.
 */

export const MAINTENANCE_MAX_MS = 30 * 60 * 1000;

export type MaintenanceRow = {
  on: boolean;
  commitSha: string | null;
  startedAt: Date;
};

/**
 * - "open": carry on as normal.
 * - "updating": show the Updating page (another version is being built).
 * - "finish": this is the new version; turn the flag off and carry on.
 */
export type MaintenanceState = "open" | "updating" | "finish";

export function maintenanceState(
  row: MaintenanceRow | null,
  thisCommit: string | undefined,
  now: Date,
): MaintenanceState {
  if (!row || !row.on) return "open";
  if (now.getTime() - row.startedAt.getTime() > MAINTENANCE_MAX_MS) return "open";
  if (thisCommit && row.commitSha && row.commitSha === thisCommit) return "finish";
  return "updating";
}

/** The page shown to everyone during an update. Plain HTML: no app code runs. */
export function updatingPage(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="15">
<title>Updating · Augustan</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: #f5f6f8; color: #0b1220; font-family: Inter, system-ui, -apple-system, "Segoe UI", sans-serif; }
  .card { background: #fff; border: 1px solid #e3e6eb; border-radius: 10px; padding: 32px 40px;
    max-width: 420px; text-align: center; }
  h1 { font-size: 20px; margin: 0 0 8px; }
  p { margin: 0; color: #5b6472; font-size: 14px; line-height: 1.5; }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: #1e6bff;
    margin-bottom: 16px; animation: pulse 1.2s ease-in-out infinite; }
  @keyframes pulse { 50% { opacity: .25; } }
  @media (prefers-color-scheme: dark) {
    body { background: #0b1220; color: #e8ebf0; }
    .card { background: #121a2b; border-color: #24304a; }
    p { color: #9aa4b5; }
  }
</style>
</head>
<body>
<div class="card">
  <div class="dot" aria-hidden="true"></div>
  <h1>Updating</h1>
  <p>Augustan is being updated with new features. This usually takes a few minutes.
  This page will reload by itself; then sign in again.</p>
</div>
</body>
</html>`;
}
