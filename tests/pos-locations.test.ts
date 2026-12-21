// Settings → POS Connection → 2. Locations (src/modules/finance/pos-locations.ts). Made-up names and IDs.
import { describe, expect, it } from "vitest";
import { planLocations, type ExistingLocation } from "@/modules/finance/pos-locations";

const G1 = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";
const G2 = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";
const existing: ExistingLocation[] = [
  { id: "a", name: "North", toastGuid: null },
  { id: "b", name: "South", toastGuid: G2 },
];

describe("planLocations", () => {
  it("links an existing location typed by name, in any case", () => {
    expect(planLocations([{ id: "", name: " north ", posId: G1.toUpperCase() }, { id: "b", name: "South", posId: G2 }], existing)).toEqual({
      updates: [{ id: "a", name: "North", before: { name: "North", toastGuid: null }, toastGuid: G1 }],
      creates: [],
    });
  });

  it("creates a location with a new name", () => {
    expect(planLocations([{ id: "b", name: "South", posId: G2 }, { id: "", name: "East  Side", posId: G1 }], existing)).toEqual({
      updates: [],
      creates: [{ name: "East Side", toastGuid: G1 }],
    });
  });

  it("renames a linked location and keeps its ID", () => {
    const plan = planLocations([{ id: "b", name: "South Mall", posId: G2 }], existing);
    expect(plan).toEqual({
      updates: [{ id: "b", name: "South Mall", before: { name: "South", toastGuid: G2 }, toastGuid: G2 }],
      creates: [],
    });
  });

  it("unlinks a location whose row was removed, never deletes it", () => {
    expect(planLocations([], existing)).toEqual({
      updates: [{ id: "b", name: "South", before: { name: "South", toastGuid: G2 }, toastGuid: null }],
      creates: [],
    });
  });

  it("ignores empty rows; nothing changed is an empty plan", () => {
    expect(planLocations([{ id: "b", name: "South", posId: G2 }, { id: "", name: " ", posId: "" }], existing)).toEqual({ updates: [], creates: [] });
  });

  it("refuses bad rows", () => {
    const err = (rows: Parameters<typeof planLocations>[0]) => ("error" in planLocations(rows, existing) ? planLocations(rows, existing) : null);
    expect(err([{ id: "", name: "", posId: G1 }])).toEqual({ error: "Row 1: type the location's name." });
    expect(err([{ id: "", name: "East", posId: "12345" }])).toMatchObject({ error: expect.stringMatching(/looks like/) });
    expect(err([{ id: "", name: "East", posId: G1 }, { id: "", name: "east", posId: "" }])).toEqual({ error: "east is listed twice." });
    expect(err([{ id: "", name: "East", posId: G1 }, { id: "", name: "West", posId: G1 }])).toEqual({ error: "Two locations have the same POS location ID." });
    expect(err([{ id: "b", name: "North", posId: G2 }])).toEqual({ error: "There is already a location called North." });
    expect(err([{ id: "gone", name: "X", posId: "" }])).toMatchObject({ error: expect.stringMatching(/no longer exists/) });
    expect(err([{ id: "", name: "x".repeat(81), posId: "" }])).toMatchObject({ error: expect.stringMatching(/too long/) });
  });
});
