/**
 * Settings → POS Connection → 2. Locations: rows of "location name + POS location ID" typed
 * on screen, turned into what to save. Pure (no database), tested in tests/pos-locations.test.ts.
 *
 * - A row that came from a linked location keeps its id: changing the name renames it.
 * - A new row whose name matches a location of the company (any case) links that location;
 *   any other name creates a new location.
 * - A linked location with no row any more is unlinked (never deleted: its books point at it).
 */
import { readToastGuid } from "./toast-api";

export type LocationRow = { id: string; name: string; posId: string };
export type ExistingLocation = { id: string; name: string; toastGuid: string | null };

export type LocationPlan = {
  /** Existing locations whose name or POS ID changes. */
  updates: { id: string; name: string; before: { name: string; toastGuid: string | null }; toastGuid: string | null }[];
  /** New locations to create. */
  creates: { name: string; toastGuid: string | null }[];
};

export function planLocations(rows: LocationRow[], existing: ExistingLocation[]): LocationPlan | { error: string } {
  const byId = new Map(existing.map((l) => [l.id, l]));
  const key = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
  const byName = new Map(existing.map((l) => [key(l.name), l]));

  // What each location should end up as: linked ones not kept in a row lose their ID.
  const target = new Map<string, { name: string; toastGuid: string | null }>();
  const creates: LocationPlan["creates"] = [];
  const seenNames = new Set<string>();
  const seenIds = new Set<string>();

  for (const [i, row] of rows.entries()) {
    const name = row.name.trim().replace(/\s+/g, " ");
    const typedId = row.posId.trim();
    if (name === "" && typedId === "") continue; // an empty row is ignored
    const label = name || `Row ${i + 1}`;
    if (name === "") return { error: `${label}: type the location's name.` };
    if (name.length > 80) return { error: `${label}: the name is too long (80 characters at most).` };
    const posId = readToastGuid(typedId);
    if (posId === "invalid") {
      return { error: `${label}: a Toast location ID looks like 3f2504e0-4f89-11d3-9a0c-0305e82c3301.` };
    }
    if (seenNames.has(key(name))) return { error: `${name} is listed twice.` };
    seenNames.add(key(name));
    if (posId) {
      if (seenIds.has(posId)) return { error: "Two locations have the same POS location ID." };
      seenIds.add(posId);
    }

    const own = row.id ? byId.get(row.id) : undefined;
    if (row.id && !own) return { error: `${label}: that location no longer exists. Reload the page.` };
    const match = own ?? byName.get(key(name));
    if (match) {
      // Renaming onto another location's name would clash.
      const other = byName.get(key(name));
      if (other && other.id !== match.id) return { error: `There is already a location called ${other.name}.` };
      if (target.has(match.id)) return { error: `${match.name} is listed twice.` };
      // Only a linked row renames; a name typed in a new row just finds the location.
      target.set(match.id, { name: own ? name : match.name, toastGuid: posId });
    } else {
      creates.push({ name, toastGuid: posId });
    }
  }

  const updates: LocationPlan["updates"] = [];
  for (const l of existing) {
    const want = target.get(l.id) ?? { name: l.name, toastGuid: null };
    if (want.name !== l.name || want.toastGuid !== l.toastGuid) {
      updates.push({ id: l.id, name: want.name, before: { name: l.name, toastGuid: l.toastGuid }, toastGuid: want.toastGuid });
    }
  }
  return { updates, creates };
}
