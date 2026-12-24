/**
 * Talks to Square's API with the seller's own access token, read-only: it lists locations, deposits,
 * searches orders and lists refunds, nothing else. The fetch function is passed in, so tests
 * use a fake Square and cost nothing.
 *
 * Square's rules followed here: "Authorization: Bearer <token>" and a pinned "Square-Version";
 * SearchOrders by closed_at needs a COMPLETED state filter and sort by CLOSED_AT; pages carry a
 * cursor until the last; on 429 wait, then try again (PosHttpClient).
 */
import {
  SQUARE_VERSION,
  squareDayRange,
  squareDayTotals,
  squareItemSales,
  type SquareLocation,
  type SquareOrder,
  type SquareRefund,
} from "./square-api";
import type { SquareSettings, ToastDay } from "./toast-api";
import { PosHttpClient, ToastApiError, type Fetch, type PosSource } from "./toast-client";

/** Far more pages than a shop has in a day; stop rather than loop forever. */
const MAX_PAGES = 100;

export class SquareClient extends PosHttpClient implements PosSource {
  constructor(
    private settings: Pick<SquareSettings, "host" | "accessToken" | "timeZone">,
    fetchFn?: Fetch,
    sleep?: (ms: number) => Promise<void>,
    now?: () => number,
  ) {
    super(fetchFn, sleep, now);
  }

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const res = await this.call(`${this.settings.host}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.settings.accessToken}`,
        "Square-Version": SQUARE_VERSION,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (res.status === 401) {
      throw new ToastApiError(
        "Square refused the access token. Paste the production access token again under 1. Connection (a sandbox token won't work).",
      );
    }
    if (res.status === 403) {
      throw new ToastApiError(
        path.startsWith("/v2/labor") || path.startsWith("/v2/team-members")
          ? "Square says the access token can't read timecards or team members (it needs TIMECARDS_READ and EMPLOYEES_READ)."
          : path.startsWith("/v2/payouts")
            ? "Square says the access token can't read deposits (it needs PAYOUTS_READ)."
            : "Square says the access token can't read this (it needs to read orders, payments and locations).",
      );
    }
    if (res.status === 429) throw new ToastApiError("Square says too many requests. Try again in a few minutes.");
    if (!res.ok) throw new ToastApiError(`Square answered with error ${res.status}. Try again later.`);
    const json = (await res.json().catch(() => null)) as T | null;
    if (json === null || typeof json !== "object") throw new ToastApiError("Square's answer couldn't be read.");
    return json;
  }

  /** The seller's locations (also checks the token works). */
  async locations(): Promise<SquareLocation[]> {
    const body = await this.request<{ locations?: SquareLocation[] }>("GET", "/v2/locations");
    return Array.isArray(body.locations) ? body.locations : [];
  }

  async check(): Promise<SquareLocation[]> {
    return this.locations();
  }

  /** Every order completed at one location during one day where the shops are, all pages. */
  async ordersForDay(locationId: string, date: string): Promise<SquareOrder[]> {
    const { start, end } = squareDayRange(date, this.settings.timeZone);
    const all: SquareOrder[] = [];
    let cursor: string | undefined;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const body = await this.request<{ orders?: SquareOrder[]; cursor?: string }>("POST", "/v2/orders/search", {
        location_ids: [locationId],
        query: {
          filter: {
            state_filter: { states: ["COMPLETED"] },
            date_time_filter: { closed_at: { start_at: start, end_at: end } },
          },
          sort: { sort_field: "CLOSED_AT", sort_order: "ASC" },
        },
        limit: 500,
        ...(cursor ? { cursor } : {}),
      });
      if (body.orders !== undefined && !Array.isArray(body.orders)) throw new ToastApiError("Square's orders answer wasn't a list.");
      all.push(...(body.orders ?? []));
      if (!body.cursor) return all;
      cursor = body.cursor;
    }
    throw new ToastApiError(`More than ${MAX_PAGES} pages of orders on ${date}: stopped, to be safe.`);
  }

  /** The refunds completed at one location during one day (they can be for earlier orders). */
  async refundsForDay(locationId: string, date: string): Promise<SquareRefund[]> {
    const { start, end } = squareDayRange(date, this.settings.timeZone);
    const all: SquareRefund[] = [];
    let cursor: string | undefined;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const query = new URLSearchParams({
        begin_time: start,
        end_time: end,
        location_id: locationId,
        status: "COMPLETED",
        sort_order: "ASC",
        limit: "100",
        ...(cursor ? { cursor } : {}),
      });
      const body = await this.request<{ refunds?: SquareRefund[]; cursor?: string }>("GET", `/v2/refunds?${query}`);
      if (body.refunds !== undefined && !Array.isArray(body.refunds)) throw new ToastApiError("Square's refunds answer wasn't a list.");
      all.push(...(body.refunds ?? []));
      if (!body.cursor) return all;
      cursor = body.cursor;
    }
    throw new ToastApiError(`More than ${MAX_PAGES} pages of refunds on ${date}: stopped, to be safe.`);
  }

  /**
   * Every timecard at one location that started on the days from..to (the business's own time zone),
   * all pages. Needs the token to read timecards (TIMECARDS_READ).
   */
  async timecards(locationId: string, from: string, to: string): Promise<unknown[]> {
    const all: unknown[] = [];
    let cursor: string | undefined;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const body = await this.request<{ timecards?: unknown[]; cursor?: string }>("POST", "/v2/labor/timecards/search", {
        query: {
          filter: {
            location_ids: [locationId],
            workday: { date_range: { start_date: from, end_date: to }, match_timecards_by: "START_AT", default_timezone: this.settings.timeZone },
          },
        },
        limit: 200,
        ...(cursor ? { cursor } : {}),
      });
      if (body.timecards !== undefined && !Array.isArray(body.timecards)) throw new ToastApiError("Square's timecards answer wasn't a list.");
      all.push(...(body.timecards ?? []));
      if (!body.cursor) return all;
      cursor = body.cursor;
    }
    throw new ToastApiError(`More than ${MAX_PAGES} pages of timecards: stopped, to be safe.`);
  }

  /** The team members assigned to one location, active or not (needs EMPLOYEES_READ). */
  async teamMembers(locationId: string): Promise<unknown[]> {
    const all: unknown[] = [];
    let cursor: string | undefined;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const body = await this.request<{ team_members?: unknown[]; cursor?: string }>("POST", "/v2/team-members/search", {
        query: { filter: { location_ids: [locationId] } },
        limit: 200,
        ...(cursor ? { cursor } : {}),
      });
      if (body.team_members !== undefined && !Array.isArray(body.team_members)) throw new ToastApiError("Square's team member list wasn't a list.");
      all.push(...(body.team_members ?? []));
      if (!body.cursor) return all;
      cursor = body.cursor;
    }
    throw new ToastApiError(`More than ${MAX_PAGES} pages of team members: stopped, to be safe.`);
  }

  /** The deposits Square made for one location, created in [begin, end) (ISO times), all pages (needs PAYOUTS_READ). */
  async payouts(locationId: string, begin: string, end: string): Promise<unknown[]> {
    const all: unknown[] = [];
    let cursor: string | undefined;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const query = new URLSearchParams({
        location_id: locationId,
        begin_time: begin,
        end_time: end,
        sort_order: "ASC",
        limit: "100",
        ...(cursor ? { cursor } : {}),
      });
      const body = await this.request<{ payouts?: unknown[]; cursor?: string }>("GET", `/v2/payouts?${query}`);
      if (body.payouts !== undefined && !Array.isArray(body.payouts)) throw new ToastApiError("Square's deposits answer wasn't a list.");
      all.push(...(body.payouts ?? []));
      if (!body.cursor) return all;
      cursor = body.cursor;
    }
    throw new ToastApiError(`More than ${MAX_PAGES} pages of deposits: stopped, to be safe.`);
  }

  /** What one deposit is made of (sales, refunds, fees…), all pages. */
  async payoutEntries(payoutId: string): Promise<unknown[]> {
    const all: unknown[] = [];
    let cursor: string | undefined;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const query = new URLSearchParams({ sort_order: "ASC", limit: "100", ...(cursor ? { cursor } : {}) });
      const body = await this.request<{ payout_entries?: unknown[]; cursor?: string }>(
        "GET",
        `/v2/payouts/${encodeURIComponent(payoutId)}/payout-entries?${query}`,
      );
      if (body.payout_entries !== undefined && !Array.isArray(body.payout_entries)) throw new ToastApiError("Square's deposit details weren't a list.");
      all.push(...(body.payout_entries ?? []));
      if (!body.cursor) return all;
      cursor = body.cursor;
    }
    throw new ToastApiError(`More than ${MAX_PAGES} pages of deposit details: stopped, to be safe.`);
  }

  async dayTotals(locationId: string, date: string): Promise<ToastDay> {
    const orders = await this.ordersForDay(locationId, date);
    const refunds = await this.refundsForDay(locationId, date);
    return { ...squareDayTotals(orders, refunds), items: squareItemSales(orders) };
  }
}
