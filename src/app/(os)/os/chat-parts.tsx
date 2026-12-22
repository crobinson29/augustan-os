"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { inputClass } from "@/components/form";
import { ask } from "../../(app)/command/actions";
import { sendToFinanceAction, uploadToChat, type ChatState } from "./actions";

/** Keeps the newest message in view, like a chat. */
export function ScrollToEnd() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "end" });
  }, []);
  return <div ref={ref} />;
}

function SendButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-label="Send"
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent text-white hover:bg-accent/90 disabled:opacity-50"
    >
      {pending ? (
        <span className="h-3 w-3 animate-pulse rounded-full bg-white" />
      ) : (
        <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor" aria-hidden="true">
          <path d="M10 3l6 6-1.4 1.4L11 6.8V17H9V6.8L5.4 10.4 4 9z" />
        </svg>
      )}
    </button>
  );
}

function UploadButton({ canUpload }: { canUpload: boolean }) {
  const { pending } = useFormStatus();
  return (
    <label
      title={canUpload ? "Upload a photo or PDF of a receipt or bill" : "Only members and above can upload"}
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line text-ink ${canUpload ? "cursor-pointer hover:bg-page" : "cursor-not-allowed opacity-50"} ${pending ? "animate-pulse" : ""}`}
    >
      <span className="sr-only">Upload a photo or PDF of a document</span>
      <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor" aria-hidden="true">
        <path d="M9 4h2v5h5v2h-5v5H9v-5H4V9h5z" />
      </svg>
      <input
        type="file"
        name="file"
        accept="image/png,image/jpeg,image/webp,image/heic,application/pdf"
        disabled={!canUpload || pending}
        className="sr-only"
        onChange={(e) => {
          if (e.currentTarget.files?.length) e.currentTarget.form?.requestSubmit();
        }}
      />
    </label>
  );
}

/** The text bar at the bottom: + (upload) on the left, the question, and Send. */
export function ChatBar({ canUpload, placeholder }: { canUpload: boolean; placeholder: string }) {
  const [upload, uploadAction] = useActionState<ChatState, FormData>(uploadToChat, {});
  const [text, setText] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);
  return (
    <div className="flex flex-col gap-2">
      {upload.error ? (
        <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">
          {upload.error}
        </p>
      ) : null}
      <div className="flex items-end gap-2 rounded-[22px] border border-line bg-panel p-2 shadow-sm">
        <form action={uploadAction}>
          <UploadButton canUpload={canUpload} />
        </form>
        <form action={ask} className="flex flex-1 items-end gap-2" onSubmit={() => setTimeout(() => setText(""), 0)}>
          <input type="hidden" name="from" value="os" />
          <label htmlFor="chat-q" className="sr-only">
            Message Augustan
          </label>
          <textarea
            id="chat-q"
            ref={area}
            name="q"
            rows={1}
            maxLength={300}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (text.trim()) e.currentTarget.form?.requestSubmit();
              }
            }}
            placeholder={placeholder}
            autoFocus
            className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-2 text-[15px] text-ink outline-none placeholder:text-muted"
          />
          <SendButton />
        </form>
      </div>
    </div>
  );
}

/** One example question that sends straight away. */
export function Example({ q }: { q: string }) {
  return (
    <form action={ask}>
      <input type="hidden" name="from" value="os" />
      <input type="hidden" name="q" value={q} />
      <button type="submit" className="rounded-full border border-line bg-panel px-3.5 py-1.5 text-sm text-ink hover:bg-page">
        {q}
      </button>
    </form>
  );
}

type AccountOption = { id: string; label: string; group: string };

/** The card under an uploaded document: check or type its details, then send it to Finance as a draft bill. */
export function SendCard({
  messageId,
  initial,
  vendors,
  accounts,
}: {
  messageId: string;
  initial: { vendor: string; date: string; total: string; reference: string };
  vendors: string[];
  accounts: AccountOption[];
}) {
  const [state, action, pending] = useActionState<ChatState, FormData>(sendToFinanceAction, {});
  const groups = [...new Set(accounts.map((a) => a.group))];
  const v = { ...initial, accountId: "", ...state.values };
  const listId = `vendors-${messageId}`;
  return (
    <form key={JSON.stringify(state.values ?? {})} action={action} className="mt-3 grid gap-2 rounded-lg border border-line bg-page p-3 sm:grid-cols-2">
      <input type="hidden" name="messageId" value={messageId} />
      <label className="text-xs text-muted">
        Vendor
        <input name="vendor" list={listId} defaultValue={v.vendor} className={inputClass} autoComplete="off" />
        <datalist id={listId}>
          {vendors.map((v) => (
            <option key={v} value={v} />
          ))}
        </datalist>
      </label>
      <label className="text-xs text-muted">
        Date
        <input name="date" type="date" defaultValue={v.date} className={inputClass} />
      </label>
      <label className="text-xs text-muted">
        Total ($)
        <input name="total" inputMode="decimal" defaultValue={v.total} className={inputClass} placeholder="e.g. 125.40" />
      </label>
      <label className="text-xs text-muted">
        Invoice or receipt number
        <input name="reference" defaultValue={v.reference} className={inputClass} />
      </label>
      <label className="text-xs text-muted sm:col-span-2">
        What it was for
        <select name="accountId" defaultValue={v.accountId} className={inputClass}>
          <option value="" disabled>
            Choose an account…
          </option>
          {groups.map((g) =>
            groups.length > 1 ? (
              <optgroup key={g} label={g}>
                {accounts.filter((a) => a.group === g).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </optgroup>
            ) : (
              accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))
            ),
          )}
        </select>
      </label>
      {state.error ? (
        <p role="alert" className="text-sm text-bad sm:col-span-2">
          {state.error}
        </p>
      ) : null}
      <div className="flex items-center gap-3 sm:col-span-2">
        <button type="submit" disabled={pending} className="rounded-lg bg-accent px-3.5 py-1.5 text-sm font-medium text-white hover:bg-accent/90 disabled:opacity-50">
          {pending ? "Sending…" : "Send to Augustan Finance"}
        </button>
        <span className="text-xs text-muted">Saved as a draft bill: nothing is in the books until it&apos;s recorded on the Bills page.</span>
      </div>
    </form>
  );
}
