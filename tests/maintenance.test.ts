import { describe, expect, it } from "vitest";
import { MAINTENANCE_MAX_MS, maintenanceState, updatingPage } from "@/lib/maintenance";

const now = new Date("2026-12-20T12:00:00Z");
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);

describe("maintenanceState", () => {
  it("is open with no row or the flag off", () => {
    expect(maintenanceState(null, "abc", now)).toBe("open");
    expect(maintenanceState({ on: false, commitSha: "new", startedAt: minutesAgo(1) }, "old", now)).toBe("open");
  });

  it("shows Updating on the old version while the new one builds", () => {
    expect(maintenanceState({ on: true, commitSha: "new", startedAt: minutesAgo(2) }, "old", now)).toBe("updating");
  });

  it("shows Updating where the version is unknown (local or older builds)", () => {
    expect(maintenanceState({ on: true, commitSha: "new", startedAt: minutesAgo(2) }, undefined, now)).toBe("updating");
  });

  it("lets the new version finish the update", () => {
    expect(maintenanceState({ on: true, commitSha: "new", startedAt: minutesAgo(2) }, "new", now)).toBe("finish");
  });

  it("ignores a flag left on too long", () => {
    const old = new Date(now.getTime() - MAINTENANCE_MAX_MS - 1);
    expect(maintenanceState({ on: true, commitSha: "new", startedAt: old }, "old", now)).toBe("open");
    const justInside = new Date(now.getTime() - MAINTENANCE_MAX_MS);
    expect(maintenanceState({ on: true, commitSha: "new", startedAt: justInside }, "old", now)).toBe("updating");
  });

  it("never lets a missing commit finish", () => {
    expect(maintenanceState({ on: true, commitSha: null, startedAt: minutesAgo(1) }, "x", now)).toBe("updating");
  });
});

describe("updatingPage", () => {
  it("says Updating and reloads itself", () => {
    const html = updatingPage();
    expect(html).toContain("<h1>Updating</h1>");
    expect(html).toContain('http-equiv="refresh"');
  });
});
