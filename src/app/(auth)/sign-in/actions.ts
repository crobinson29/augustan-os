"use server";

import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";

/**
 * One-click sign-in to the demo account (demo@augustan.test), for showing Augustan to people.
 * Only works while running on your own computer (npm run dev), never on a live server,
 * and the password stays on the server: it is read from .env, not sent to the browser.
 */
export async function signInAsDemo(): Promise<void> {
  const password = process.env.DEMO_USER_PASSWORD;
  if (process.env.NODE_ENV === "production" || !password) {
    throw new Error("The demo sign-in is only available in development.");
  }
  // The nextCookies plugin in src/lib/auth.ts saves the sign-in cookie for us.
  await auth.api.signInEmail({ body: { email: "demo@augustan.test", password } });
  redirect("/divisions");
}
