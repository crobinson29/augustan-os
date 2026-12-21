import pg from "pg";
import { maintenanceState, type MaintenanceRow, type MaintenanceState } from "./maintenance";

/**
 * Reads the "Updating" flag for the proxy (src/proxy.ts). The answer is kept for
 * CACHE_MS so pages don't wait on the database for every request. Any database error
 * counts as "open": the Updating page must never lock people out by mistake.
 */
const CACHE_MS = 10_000;

let pool: pg.Pool | null = null;
let cached: { at: number; state: MaintenanceState } | null = null;

function getPool() {
  pool ??= new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  return pool;
}

export async function currentMaintenance(): Promise<MaintenanceState> {
  const now = Date.now();
  if (cached && now - cached.at < CACHE_MS) return cached.state;
  let state: MaintenanceState = "open";
  try {
    const result = await getPool().query<{ on: boolean; commit_sha: string | null; started_at: Date }>(
      `SELECT "on", commit_sha, started_at FROM app_maintenance WHERE id = 1`,
    );
    const r = result.rows[0];
    const row: MaintenanceRow | null = r ? { on: r.on, commitSha: r.commit_sha, startedAt: r.started_at } : null;
    state = maintenanceState(row, process.env.VERCEL_GIT_COMMIT_SHA, new Date(now));
    if (state === "finish") {
      await getPool().query(`UPDATE app_maintenance SET "on" = false WHERE id = 1 AND commit_sha = $1`, [
        process.env.VERCEL_GIT_COMMIT_SHA,
      ]);
      state = "open";
    }
  } catch {
    state = "open";
  }
  cached = { at: now, state };
  return state;
}
