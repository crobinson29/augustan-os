"use client";

import { useState } from "react";
import { inputClass } from "@/components/form";

export type Ingredient = { ref: string; label: string; unit: string; hcPerUnit: string };
type Row = { ref: string; quantity: string };

/** Ingredient lines: pick an item or recipe and how much (in its recipe unit). */
export function RecipeLines({ choices, initial }: { choices: Ingredient[]; initial: Row[] }) {
  const [rows, setRows] = useState<Row[]>(initial.length ? initial : [{ ref: "", quantity: "" }]);
  const set = (i: number, change: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...change } : r)));
  const unitOf = (ref: string) => choices.find((c) => c.ref === ref)?.unit ?? "";
  return (
    <div className="flex flex-col gap-2 sm:col-span-2 lg:col-span-4">
      <span className="font-medium">Ingredients</span>
      {rows.map((r, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <select name="ingredient" value={r.ref} onChange={(e) => set(i, { ref: e.target.value })} aria-label={`Ingredient ${i + 1}`} className={`${inputClass} mt-0 w-72`}>
            <option value="">Choose…</option>
            {choices.map((c) => <option key={c.ref} value={c.ref}>{c.label}</option>)}
          </select>
          <input name="quantity" value={r.quantity} onChange={(e) => set(i, { quantity: e.target.value })} inputMode="decimal" aria-label={`Amount ${i + 1}`} className={`${inputClass} mt-0 w-24`} placeholder="0" />
          <span className="w-16 text-zinc-500">{unitOf(r.ref)}</span>
          <button type="button" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} className="text-zinc-500 underline">Remove</button>
        </div>
      ))}
      <button type="button" onClick={() => setRows((rs) => [...rs, { ref: "", quantity: "" }])} className="w-fit underline">+ Add an ingredient</button>
    </div>
  );
}
