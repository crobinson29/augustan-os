import { describe, expect, it } from "vitest";
import {
  fitsBillQuantity,
  formatPoNumber,
  orderQuantity,
  poTotal,
  receivedTotal,
  receivingPlan,
  suggestedOrders,
  whyNotEditOrder,
  whyNotReceive,
  type ParItem,
} from "@/modules/purchasing/purchasing";

describe("purchase orders", () => {
  it("numbers and totals", () => {
    expect(formatPoNumber(7)).toBe("PO-0007");
    expect(poTotal([{ quantityMilli: 2000n, unitCost: 4800n }, { quantityMilli: 1500n, unitCost: 1999n }])).toBe(9600n + 2999n);
    expect(receivedTotal([{ receivedMilli: null, receivedCost: null, unitCost: 100n }, { receivedMilli: 3000n, receivedCost: null, unitCost: 250n }])).toBe(750n);
  });
  it("rounds what to order up to whole units", () => {
    expect(orderQuantity(1200n)).toBe(2000n);
    expect(orderQuantity(3000n)).toBe(3000n);
    expect(orderQuantity(0n)).toBe(0n);
    expect(orderQuantity(-500n)).toBe(0n);
  });
  it("says when an order can be changed or received", () => {
    expect(whyNotEditOrder("SENT")).toBeNull();
    expect(whyNotEditOrder("RECEIVED")).toMatch(/received/);
    expect(whyNotReceive("SENT", 2)).toBeNull();
    expect(whyNotReceive("DRAFT", 0)).toBe("The order has no lines.");
    expect(whyNotReceive("CANCELLED", 2)).toBe("This order was cancelled.");
  });
});

describe("suggestedOrders", () => {
  const item = (id: string, vendorId: string | null, parMilli: number | null): ParItem => ({ id, name: id, vendorId, parMilli, unitCost: 100n, accountId: "a", countUnit: "case" });
  it("groups what's below par by vendor", () => {
    const onHand = new Map([["mix", 2500n], ["cones", 5000n], ["cups", 0n]]);
    const s = suggestedOrders([item("mix", "dairy", 4000), item("cones", "dairy", 4000), item("cups", null, 2000), item("napkins", "paper", null), item("fudge", "dairy", 1000)], onHand);
    expect([...s.byVendor.keys()]).toEqual(["dairy"]);
    expect(s.byVendor.get("dairy")!.map((x) => [x.item.id, x.quantityMilli, x.onHandMilli])).toEqual([
      ["mix", 2000n, 2500n],
      ["fudge", 1000n, 0n],
    ]);
    expect(s.noVendor.map((i) => i.id)).toEqual(["cups"]);
  });
});

describe("receivingPlan", () => {
  const lines = [
    { id: "1", itemId: "mix", description: "Mix", quantityMilli: 4000n, unitCost: 3840n, accountId: "food", receivedMilli: 4000n, receivedCost: 3840n },
    { id: "2", itemId: "cones", description: "Cones", quantityMilli: 2000n, unitCost: 6400n, accountId: "food", receivedMilli: 1000n, receivedCost: 6600n },
    { id: "3", itemId: null, description: "Delivery", quantityMilli: 1000n, unitCost: 1500n, accountId: "freight", receivedMilli: 0n, receivedCost: 1500n },
  ];
  it("bills what arrived and finds changes", () => {
    const p = receivingPlan(lines, new Map([["mix", 3840n], ["cones", 6400n]]));
    expect(p.billLines).toEqual([
      { description: "Mix", quantityMilli: 4000n, unitPrice: 3840n, accountId: "food" },
      { description: "Cones", quantityMilli: 1000n, unitPrice: 6600n, accountId: "food" },
    ]);
    expect(p.costChanges).toEqual([{ itemId: "cones", from: 6400n, to: 6600n }]);
    expect(p.differences.map((d) => d.description)).toEqual(["Cones", "Delivery"]);
    expect(p.ordered).toBe(15360n + 12800n + 1500n);
    expect(p.received).toBe(15360n + 6600n);
    expect(p.change).toBe(p.received - p.ordered);
  });
  it("checks bill quantities", () => {
    expect(fitsBillQuantity(1n)).toBe(true);
    expect(fitsBillQuantity(0n)).toBe(false);
    expect(fitsBillQuantity(10_000_000_000n)).toBe(false);
  });
});

describe("partial receipts", () => {
  it("still to come never goes below zero", async () => {
    const { stillToCome } = await import("@/modules/purchasing/purchasing");
    expect(stillToCome(10_000n, null)).toBe(10_000n);
    expect(stillToCome(10_000n, 4_000n)).toBe(6_000n);
    expect(stillToCome(10_000n, 12_000n)).toBe(0n);
  });
  it("received when every line is complete, or when nothing more is coming", async () => {
    const { afterReceipt } = await import("@/modules/purchasing/purchasing");
    const lines = [
      { orderedMilli: 10_000n, receivedSoFarMilli: 4_000n, thisTimeMilli: 6_000n },
      { orderedMilli: 5_000n, receivedSoFarMilli: null, thisTimeMilli: 2_000n },
    ];
    expect(afterReceipt(lines, false)).toBe("PARTIAL");
    expect(afterReceipt(lines, true)).toBe("RECEIVED");
    expect(afterReceipt([{ ...lines[1], thisTimeMilli: 5_000n }, lines[0]], false)).toBe("RECEIVED");
  });
  it("a partly received order can be received again but not edited", async () => {
    const { whyNotEditOrder, whyNotReceive } = await import("@/modules/purchasing/purchasing");
    expect(whyNotReceive("PARTIAL", 2)).toBeNull();
    expect(whyNotEditOrder("PARTIAL")).toMatch(/Part of this order/);
  });
});

describe("vendor price lists", () => {
  it("reads prices, blanks and codes", async () => {
    const { readPriceList } = await import("@/modules/purchasing/purchasing");
    const v: Record<string, string> = { price_a: "42.5", code_a: " SKU-1 ", price_b: "", code_b: "x", price_c: "$1,200" };
    expect(readPriceList((n) => v[n] ?? null, ["a", "b", "c"])).toEqual([
      { itemId: "a", unitCost: 4250n, vendorCode: "SKU-1" },
      { itemId: "b", unitCost: null, vendorCode: null },
      { itemId: "c", unitCost: 120000n, vendorCode: null },
    ]);
    expect(readPriceList((n) => ({ price_a: "4.255" })[n] ?? null, ["a"])).toEqual({ error: "Type prices like 42.50.", itemId: "a" });
  });
  it("uses the vendor's price and spots a cheaper vendor", async () => {
    const { orderCost, cheaperElsewhere } = await import("@/modules/purchasing/purchasing");
    const prices = new Map([["v1", 4000n]]);
    expect(orderCost(4200n, "v1", prices)).toBe(4000n);
    expect(orderCost(4200n, "v2", prices)).toBe(4200n);
    expect(orderCost(4200n, null, prices)).toBe(4200n);
    const list = [{ contactId: "v1", name: "One", unitCost: 4000n }, { contactId: "v2", name: "Two", unitCost: 3800n }, { contactId: "v3", name: "Three", unitCost: 3900n }];
    expect(cheaperElsewhere("v1", list)).toEqual({ name: "Two", unitCost: 3800n });
    expect(cheaperElsewhere("v2", list)).toBeNull();
    expect(cheaperElsewhere("v9", list)).toBeNull();
  });
});
