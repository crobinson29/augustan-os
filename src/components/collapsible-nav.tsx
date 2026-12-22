"use client";

import { useId, useState } from "react";

/**
 * The navy sidebar's frame. On wide screens it is a fixed column with everything showing. On
 * phones only the name and a Menu button show at the top; the button opens the menu (and who is
 * signed in) under it, and choosing a page closes it again.
 */
export function CollapsibleNav({ brand, children, className = "" }: { brand: React.ReactNode; children: React.ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <aside
      className={`flex w-full shrink-0 flex-col bg-navy text-[#c9d1df] md:sticky md:top-0 md:h-screen md:w-62 md:overflow-y-auto [scrollbar-color:#243049_transparent] [scrollbar-width:thin] ${className}`}
    >
      <div className="flex items-center gap-3 px-5 pt-4 pb-3 md:pt-5">
        <div className="min-w-0 flex-1">{brand}</div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
          className="flex min-h-10 items-center gap-2 rounded-lg border border-[#243049] px-3 text-sm font-medium text-white md:hidden"
        >
          <span aria-hidden="true" className="text-base leading-none">{open ? "✕" : "☰"}</span>
          {open ? "Close" : "Menu"}
        </button>
      </div>
      <div
        id={id}
        className={`${open ? "flex" : "hidden"} min-h-0 flex-col md:flex md:flex-1`}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a")) setOpen(false);
        }}
      >
        {children}
      </div>
    </aside>
  );
}
