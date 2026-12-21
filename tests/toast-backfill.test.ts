// "Backfill last 2 years" on Settings → POS Connection: the chunk plan, carrying on after a
// request runs out of time, the one retry, and the Toast client's deadline. All made up.
import { describe, expect, it } from "vitest";
import { backfillChunks, datesFrom, pairsToDo, runBackfill, type ChunkAnswer } from "@/modules/finance/toast-api";
import { ToastClient, ToastTimeUp } from "@/modules/finance/toast-client";

const ok = (n: Partial<ChunkAnswer> = {}): ChunkAnswer => ({ recorded: 0, already: 0, closed: 0, skipped: 0, ...n });

describe("backfillChunks", () => {
  it("covers the same date two years ago up to yesterday in chunks of at most 31 days, newest first", () => {
    const chunks = backfillChunks("2026-12-20");
    expect(chunks).toHaveLength(24);
    expect(chunks[0]).toEqual({ from: "2026-11-19", to: "2026-12-19" });
    expect(chunks.at(-1)!.from).toBe("2024-12-20");
    const days = chunks.map((c) => datesFrom(c.from, c.to));
    expect(days.every((d) => d.length <= 31)).toBe(true);
    expect(days.flat()).toHaveLength(730);
    for (let i = 1; i < chunks.length; i++) {
      expect(datesFrom(chunks[i].to, chunks[i - 1].from)).toHaveLength(2);
    }
  });

  it("can still do one year: 12 chunks", () => {
    const chunks = backfillChunks("2026-12-20", 1);
    expect(chunks).toHaveLength(12);
    expect(chunks[0]).toEqual({ from: "2026-11-19", to: "2026-12-19" });
    expect(chunks[11]).toEqual({ from: "2025-12-20", to: "2026-01-12" });
    const days = chunks.map((c) => datesFrom(c.from, c.to));
    expect(days.every((d) => d.length <= 31)).toBe(true);
    expect(days.flat()).toHaveLength(365);
    // No gaps and no overlaps: each chunk ends the day before the previous one starts.
    for (let i = 1; i < chunks.length; i++) {
      expect(datesFrom(chunks[i].to, chunks[i - 1].from)).toHaveLength(2);
    }
  });

  it("counts back from Feb 29 to Feb 28", () => {
    const chunks = backfillChunks("2028-02-29");
    expect(chunks.at(-1)!.from).toBe("2026-02-28");
    expect(backfillChunks("2028-02-29", 1).at(-1)!.from).toBe("2027-02-28");
    expect(chunks[0].to).toBe("2028-02-28");
  });
});

describe("pairsToDo", () => {
  const shops = [{ id: "a" }, { id: "b" }];
  const dates = ["2026-01-01", "2026-01-02"];
  it("works shop by shop, and carries on from where a request stopped", () => {
    expect(pairsToDo(shops, dates).map((p) => `${p.shop.id}:${p.date}`)).toEqual([
      "a:2026-01-01",
      "a:2026-01-02",
      "b:2026-01-01",
      "b:2026-01-02",
    ]);
    expect(pairsToDo(shops, dates, "b:2026-01-01").map((p) => `${p.shop.id}:${p.date}`)).toEqual(["b:2026-01-01", "b:2026-01-02"]);
    expect(pairsToDo(shops, dates, "zz:2026-01-01")).toHaveLength(4);
  });
});

describe("runBackfill", () => {
  const chunks = [
    { from: "2026-11-01", to: "2026-11-30" },
    { from: "2026-10-01", to: "2026-10-31" },
    { from: "2026-09-01", to: "2026-09-30" },
  ];

  it("runs the chunks one after another, showing '1 of 3', '2 of 3', '3 of 3'", async () => {
    const seen: string[] = [];
    const asked: string[] = [];
    const result = await runBackfill(
      chunks,
      async (c) => {
        asked.push(c.from);
        return ok({ recorded: 2, already: 1 });
      },
      (chunk, of) => seen.push(`${chunk} of ${of}`),
    );
    expect(seen).toEqual(["1 of 3", "2 of 3", "3 of 3"]);
    expect(asked).toEqual(["2026-11-01", "2026-10-01", "2026-09-01"]);
    expect(result).toMatchObject({ done: 3, recorded: 6, already: 3 });
    expect(result.failed).toBeUndefined();
  });

  it("carries on with the same chunk when a request runs out of time", async () => {
    const calls: (string | undefined)[] = [];
    const answers = [ok({ recorded: 5, resume: "s:2026-11-20" }), ok({ recorded: 3 }), ok(), ok()];
    const result = await runBackfill(chunks, async (c) => {
      calls.push(c.resume);
      return answers.shift()!;
    });
    expect(calls).toEqual([undefined, "s:2026-11-20", undefined, undefined]);
    expect(result).toMatchObject({ done: 3, recorded: 8 });
  });

  it("retries a failed chunk once, from the shop-day that failed", async () => {
    const calls: (string | undefined)[] = [];
    const answers = [ok({ recorded: 4, error: "Toast's server had a problem.", resume: "s:2026-11-10" }), ok({ recorded: 2 }), ok(), ok()];
    const result = await runBackfill(chunks, async (c) => {
      calls.push(c.resume);
      return answers.shift()!;
    });
    expect(calls).toEqual([undefined, "s:2026-11-10", undefined, undefined]);
    expect(result).toMatchObject({ done: 3, recorded: 6 });
  });

  it("stops after the second failure of a chunk and says which one", async () => {
    let n = 0;
    const result = await runBackfill(chunks, async () => {
      n += 1;
      if (n === 1) return ok({ recorded: 3 });
      return ok({ error: "Toast refused the credentials." });
    });
    expect(n).toBe(3); // chunk 1, then chunk 2 twice
    expect(result.done).toBe(1);
    expect(result.recorded).toBe(3);
    expect(result.failed).toEqual({ chunk: 2, from: "2026-10-01", to: "2026-10-31", error: "Toast refused the credentials." });
  });

  it("treats a request that failed outright (lost connection) like a failure", async () => {
    let n = 0;
    const result = await runBackfill([chunks[0]], async () => {
      n += 1;
      if (n === 1) throw new Error("network");
      return ok({ recorded: 1 });
    });
    expect(result).toMatchObject({ done: 1, recorded: 1 });
  });

  it("doesn't loop forever when a request keeps running out of time without progress", async () => {
    const result = await runBackfill([chunks[0]], async () => ok({ resume: "s:2026-11-02" }));
    expect(result.failed?.error).toMatch(/too slowly/);
  });

  it("keeps the shop-days left out, with the reason", async () => {
    const result = await runBackfill([chunks[0]], async () =>
      ok({ skipped: 1, leftOut: [{ shop: "North", date: "2026-11-03", detail: "off by $3.00" }] }),
    );
    expect(result.leftOut).toEqual([{ shop: "North", date: "2026-11-03", detail: "off by $3.00" }]);
  });
});

describe("Toast client deadline", () => {
  const settings = { host: "https://ws-api.toasttab.com", clientId: "id", clientSecret: "secret" };

  it("doesn't start a request with less than 3 seconds left", async () => {
    let fetched = 0;
    const client = new ToastClient(settings, async () => {
      fetched += 1;
      return new Response("{}");
    }, async () => {}, () => 1_000_000);
    client.deadline = 1_002_000;
    await expect(client.check()).rejects.toBeInstanceOf(ToastTimeUp);
    expect(fetched).toBe(0);
  });

  it("doesn't wait out a 'too many requests' answer past the deadline", async () => {
    let clock = 0;
    const slept: number[] = [];
    const client = new ToastClient(
      settings,
      async () => new Response("", { status: 429, headers: { "retry-after": "30" } }),
      async (ms) => {
        slept.push(ms);
        clock += ms;
      },
      () => clock,
    );
    client.deadline = 20_000;
    await expect(client.check()).rejects.toBeInstanceOf(ToastTimeUp);
    expect(slept).toEqual([]);
  });

  it("without a deadline behaves as before", async () => {
    const client = new ToastClient(settings, async () => new Response("", { status: 401 }), async () => {});
    await expect(client.check()).rejects.toThrow(/client ID and secret/);
  });
});
