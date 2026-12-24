/**
 * Talks to Toast's API with "standard API access" credentials (read-only: GET requests only,
 * plus the sign-in). The fetch function is passed in, so tests use a fake Toast and cost
 * nothing.
 *
 * Toast's rules followed here: sign in at /authentication/v1/authentication/login with
 * userAccessType TOAST_MACHINE_CLIENT; send the token as "Authorization: Bearer"; name the
 * shop in the Toast-Restaurant-External-ID header; ordersBulk pages hold at most 100 orders;
 * on 429 (too many requests) wait as Toast says, then try again.
 */
import { businessDateParam, toastDayTotals, toastItemSales, type ToastDay, type ToastOrder, type ToastPayment, type ToastSettings } from "./toast-api";

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export class ToastApiError extends Error {}

const PAGE_SIZE = 100;
/** 100 pages of 100 orders is far more than a shop sells in a day; stop rather than loop forever. */
const MAX_PAGES = 100;
const TIMEOUT_MS = 20_000;

/**
 * Thrown when the client's time is up (see `deadline`): nothing half done, the caller stops and
 * carries on in a new request. Keeps each request inside the host's time limit.
 */
export class ToastTimeUp extends Error {
  constructor() {
    super("Out of time for this request.");
  }
}

/** Don't start a request with less than this left: it could need all of it. */
const MIN_LEFT_MS = 3_000;

/**
 * What the sync needs from any POS: one shop's day added up, a sign-in check, and a deadline.
 * `posId` is the shop's ID in the POS (Location.toastGuid).
 */
export interface PosSource {
  deadline: number | null;
  check(): Promise<unknown>;
  dayTotals(posId: string, date: string): Promise<ToastDay>;
}

/** Requests with a deadline and polite retries on 429 (too many requests), for any POS. */
export class PosHttpClient {
  /** Epoch ms after which no request is started or waited for (null = no limit). */
  deadline: number | null = null;

  constructor(
    protected fetchFn: Fetch = (url, init) => fetch(url, init),
    protected sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
    protected now: () => number = () => Date.now(),
  ) {}

  /** Milliseconds left before the deadline (Infinity without one). */
  protected left(): number {
    return this.deadline === null ? Infinity : this.deadline - this.now();
  }

  protected async call(url: string, init: RequestInit): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      if (this.left() < MIN_LEFT_MS) throw new ToastTimeUp();
      let res: Response;
      try {
        res = await this.fetchFn(url, { ...init, signal: AbortSignal.timeout(Math.min(TIMEOUT_MS, this.left())) });
      } catch {
        if (this.left() < MIN_LEFT_MS) throw new ToastTimeUp();
        throw new ToastApiError("Couldn't reach the POS. Check the internet connection and the API hostname under Connection.");
      }
      if (res.status !== 429 || attempt >= 4) return res;
      const header = Number(res.headers.get("retry-after"));
      const wait = Number.isFinite(header) && header > 0 ? Math.min(header, 30) * 1000 : 1000 * attempt;
      if (wait > this.left() - MIN_LEFT_MS) throw new ToastTimeUp();
      await this.sleep(wait);
    }
  }
}

export class ToastClient extends PosHttpClient implements PosSource {
  private token: { value: string; expiresAt: number } | null = null;

  constructor(
    private settings: Pick<ToastSettings, "host" | "clientId" | "clientSecret">,
    fetchFn?: Fetch,
    sleep?: (ms: number) => Promise<void>,
    now?: () => number,
  ) {
    super(fetchFn, sleep, now);
  }

  /** One shop's business day: its orders and the payments refunded that day, added up. */
  async dayTotals(restaurantGuid: string, date: string): Promise<ToastDay> {
    const orders = await this.ordersForDay(restaurantGuid, date);
    const refunds = await this.refundsForDay(restaurantGuid, date);
    return { ...toastDayTotals(orders, refunds), items: toastItemSales(orders) };
  }

  /** Signs in (or reuses the token until a minute before it runs out). */
  private async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.token.expiresAt) return this.token.value;
    const res = await this.call(`${this.settings.host}/authentication/v1/authentication/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: this.settings.clientId,
        clientSecret: this.settings.clientSecret,
        userAccessType: "TOAST_MACHINE_CLIENT",
      }),
    });
    if (res.status === 401 || res.status === 403) {
      throw new ToastApiError("The POS refused the credentials. Check the client ID and secret under Connection.");
    }
    if (!res.ok) throw new ToastApiError(`The POS sign-in failed (error ${res.status}). Try again later.`);
    const body = (await res.json().catch(() => null)) as { token?: { accessToken?: string; expiresIn?: number } } | null;
    const value = body?.token?.accessToken;
    if (!value) throw new ToastApiError("The POS sign-in answer had no token.");
    const seconds = Number(body?.token?.expiresIn) || 3600;
    this.token = { value, expiresAt: Date.now() + Math.max(seconds - 60, 30) * 1000 };
    return value;
  }

  private async get<T>(path: string, restaurantGuid: string, query: Record<string, string>): Promise<T> {
    const url = `${this.settings.host}${path}?${new URLSearchParams(query)}`;
    const res = await this.call(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${await this.accessToken()}`,
        "Toast-Restaurant-External-ID": restaurantGuid,
        Accept: "application/json",
      },
    });
    if (res.status === 401 || res.status === 403) {
      throw new ToastApiError(
        "The POS refused the request. Check that the credentials include this location and can read orders.",
      );
    }
    if (res.status === 429) throw new ToastApiError("The POS says too many requests. Try again in a few minutes.");
    if (!res.ok) throw new ToastApiError(`The POS answered with error ${res.status}. Try again later.`);
    return (await res.json()) as T;
  }

  /**
   * Time entries (clock in / out) for one shop, raw, for each range (Toast allows up to 30 days a request;
   * ISO dates with milliseconds and offset). Needs the labor:read scope (in standard API access).
   */
  async timeEntries(restaurantGuid: string, ranges: readonly { start: string; end: string }[]): Promise<unknown[]> {
    const all: unknown[] = [];
    for (const r of ranges) {
      const batch = await this.get<unknown>("/labor/v1/timeEntries", restaurantGuid, { startDate: r.start, endDate: r.end });
      if (!Array.isArray(batch)) throw new ToastApiError("The POS time entries answer wasn't a list.");
      all.push(...batch);
    }
    return all;
  }

  /** The shop's employees, raw (labor.employees:read scope, in standard API access). */
  async employees(restaurantGuid: string): Promise<unknown> {
    return this.get<unknown>("/labor/v1/employees", restaurantGuid, {});
  }

  /** Checks the credentials work (signs in). */
  async check(): Promise<void> {
    this.token = null;
    await this.accessToken();
  }

  /** Every order of one shop's business day ("YYYY-MM-DD"), all pages. */
  async ordersForDay(restaurantGuid: string, date: string): Promise<ToastOrder[]> {
    const all: ToastOrder[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const batch = await this.get<ToastOrder[]>("/orders/v2/ordersBulk", restaurantGuid, {
        businessDate: businessDateParam(date),
        pageSize: String(PAGE_SIZE),
        page: String(page),
      });
      if (!Array.isArray(batch)) throw new ToastApiError("The POS orders answer wasn't a list.");
      all.push(...batch);
      if (batch.length < PAGE_SIZE) return all;
      await this.sleep(250); // Toast allows five ordersBulk requests a second per shop
    }
    throw new ToastApiError(`More than ${MAX_PAGES * PAGE_SIZE} orders on ${date}: stopped, to be safe.`);
  }

  /** The payments refunded during one business day (they can belong to earlier orders). */
  async refundsForDay(restaurantGuid: string, date: string): Promise<ToastPayment[]> {
    const guids = await this.get<string[]>("/orders/v2/payments", restaurantGuid, {
      refundBusinessDate: businessDateParam(date),
    });
    if (!Array.isArray(guids)) throw new ToastApiError("The POS refunds answer wasn't a list.");
    const out: ToastPayment[] = [];
    for (const guid of guids) {
      if (typeof guid !== "string" || !/^[0-9a-f-]{36}$/i.test(guid)) continue;
      out.push(await this.get<ToastPayment>(`/orders/v2/payments/${guid}`, restaurantGuid, {}));
    }
    return out;
  }
}
