// All sign-in requests (sign up, sign in, sign out, session checks) go through here.
import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";

export const { GET, POST } = toNextJsHandler(auth);
