import axios, { AxiosError } from "axios";
import { tokenStorage } from "@/utils/tokenStorage";
import { API_URL } from "./baseUrl";

export const api = axios.create({
  baseURL: API_URL,
  allowAbsoluteUrls: false,
  timeout: 20000,
});

const publicPaths = new Set([
  "/auth/agent/login", "/auth/agent/forgot-password", "/auth/agent/reset-password",
  "/agent/auth/set-password", "/agent/apply",
]);

api.interceptors.request.use(async (config) => {
  if (publicPaths.has(config.url ?? "")) {
    config.headers.delete("Authorization");
    return config;
  }
  const token = await tokenStorage.get();
  if (token && !config.headers.Authorization) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

type UnauthorizedHandler = (token: string) => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null) {
  unauthorizedHandler = handler;
}

/* A 401 means "your session has ended" only for a request that was sent
   with a session, and never for the sign-out call itself.

   It used to sign the user out on ANY 401. Signing out sends one last
   request to the server, which by then has no token and is answered 401,
   which signed the user out again, which sent another request… an endless
   stream of them (dozens a second) until the app was closed. It started on
   every sign-out, on every expired session, and on a wrong password at
   sign-in (also a 401), and while it ran it threw the user straight back
   out of any new sign-in. */
api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const config = error.config;
    const sentWithSession = Boolean(config?.headers?.Authorization);
    const isSignOut = /\/logout$/.test(config?.url ?? "");

    if (error.response?.status === 401 && sentWithSession && !isSignOut) {
      const current = await tokenStorage.get().catch(() => null);
      // A response belonging to an older login cannot expire the new one.
      if (current && config?.headers?.Authorization === `Bearer ${current}`) unauthorizedHandler?.(current);
    }
    return Promise.reject(error);
  },
);

/**
 * True when the backend has already settled a payment it could not apply:
 * refunded to the customer, or handed to the office when the refund failed.
 * Retrying cannot record it, so there is nothing more for the agent to do.
 */
export function isSettledPaymentFailure(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  const data = error.response?.data as { refunded?: unknown; terminal?: boolean } | undefined;
  return typeof data?.refunded === "boolean" || data?.terminal === true;
}

/**
 * True when sending the same request again may work: it got no answer at
 * all (no signal, a timeout), or the server said it was busy or had failed.
 * A plain refusal (400, 403, 404) will be refused again.
 */
export function isRetryableFailure(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  const status = error.response?.status;
  return status === undefined || status >= 500 || status === 408 || status === 409 || status === 429;
}

export function getErrorMessage(error: unknown, fallback = "Something went wrong. Please try again."): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as { message?: string } | undefined;
    if (typeof data?.message === "string" && data.message.trim()) return data.message;
    if (error.code === "ECONNABORTED") return "Request timed out. Check your connection and try again.";
    if (!error.response) return "Can't reach the server. Check your internet connection.";
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
