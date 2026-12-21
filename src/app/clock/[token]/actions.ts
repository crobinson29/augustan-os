"use server";

import { greet, punch, type ClockGreeting } from "@/modules/scheduling/time-clock-data";
import { readClockAction } from "@/modules/scheduling/time-clock";

// The time clock tablet. No one is signed in here: each call is checked against the clock
// link's code (only its SHA-256 is stored; turned-off clocks are refused) and then the
// employee's PIN at that clock's company (five wrong PINs lock the clock). It can only add
// clock-ins, breaks and clock-outs for the person whose PIN was typed.

export type ClockPadState =
  | { step: "pin"; error?: string }
  | ({ step: "choose"; pin: string } & ClockGreeting)
  | { step: "done"; message: string };

const text = (form: FormData, k: string) => String(form.get(k) ?? "").slice(0, 100);

export async function clockAction(_prev: ClockPadState, form: FormData): Promise<ClockPadState> {
  const token = text(form, "token");
  const pin = text(form, "pin");
  const chosen = text(form, "do");
  if (!chosen) {
    const who = await greet(token, pin);
    if ("error" in who) return { step: "pin", error: who.error };
    return { step: "choose", pin, ...who };
  }
  const action = readClockAction(chosen);
  if (!action) return { step: "pin", error: "Choose what to do." };
  const result = await punch(token, pin, action);
  if ("error" in result) return { step: "pin", error: result.error };
  return { step: "done", message: result.message };
}
