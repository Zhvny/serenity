import type { MiddlewareHandler } from "hono";
import type { Context } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { getConnInfo } from "@hono/node-server/conninfo";
import { getRedis } from "../db/redis.js";

export function corsMw(): MiddlewareHandler {
  // Daftar origin boleh koma (prod SWA + admin lokal): hono/cors refleksikan yang cocok.
  const origins = (process.env.FRONTEND_ORIGIN ?? "http://localhost:5173").split(",").map((s) => s.trim());
  return cors({ origin: origins, credentials: true, exposeHeaders: ["x-cart-id"] });
}

export function loggerMw(): MiddlewareHandler {
  return logger();
}

// Header keamanan dasar (CSP/HSTS/anti-clickjacking/nosniff/referrer). Mount global.
export function securityHeaders(): MiddlewareHandler {
  return async (c, next) => {
    await next();
    c.header("Content-Security-Policy", "default-src 'self'");
    c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    c.header("X-Frame-Options", "DENY");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
  };
}

const WINDOW_SEC = 60;
const LIMITS: Record<string, number> = { GET: 120, POST: 20, PUT: 10, DELETE: 10 };

// Fallback in-memory saat Redis unreachable (prod tanpa Redis): per-replika.
// ponytail: tak konsisten lintas replika; Redis tetap sumber utama bila ada.
// Diekspor untuk test; RATE_LIMIT_STORE=memory memaksa jalur ini.
const mem = new Map<string, { n: number; reset: number }>();
export function memRateCount(key: string): number {
  const now = Date.now();
  const e = mem.get(key);
  if (e === undefined || e.reset <= now) {
    mem.set(key, { n: 1, reset: now + WINDOW_SEC * 1000 });
    if (mem.size > 10000) {
      for (const [k, v] of mem) if (v.reset <= now) mem.delete(k);
    }
    return 1;
  }
  e.n += 1;
  return e.n;
}

function firstForwardedIp(xff: string | undefined): string | undefined {
  const first = xff?.split(",")[0]?.trim();
  return first === undefined || first === "" ? undefined : first;
}

export function clientIp(xff: string | undefined, remoteIp = "local"): string {
  const environment = process.env.ENV ?? process.env.NODE_ENV ?? "development";
  if (environment !== "development" && environment !== "test" && process.env.TRUST_PROXY !== "true") return remoteIp;
  const first = firstForwardedIp(xff);
  if (first === undefined) return remoteIp;
  return first;
}

export function requestIp(c: Context): string {
  let remoteIp = "local";
  try {
    remoteIp = getConnInfo(c).remote.address ?? remoteIp;
  } catch {
    // Hono's in-memory test adapter has no Node socket.
  }
  return clientIp(c.req.header("x-forwarded-for"), remoteIp);
}

// Rate-limit per IP per tier method (storage Redis bersama agar konsisten lintas replica).
// INCR+EXPIRE atomic via pipeline; fail-open bila Redis unreachable (log mask di app.onError).
export function tieredRateLimit(): MiddlewareHandler {
  return async (c, next) => {
    const method = c.req.method;
    const limit = LIMITS[method];
    if (limit === undefined) return next();
    const ip = requestIp(c);
    const key = `rl:${method}:${ip}`;
    let count: number;
    if (process.env.RATE_LIMIT_STORE === "memory") {
      count = memRateCount(key);
    } else {
      try {
        const r = getRedis();
        // lazyConnect + enableOfflineQueue: perintah pertama memicu connect & di-antre;
        // tak perlu r.connect() manual (menghindari balapan "already connecting").
        const res = await r.multi().incr(key).expire(key, WINDOW_SEC, "NX").exec();
        const incr = res?.[0]?.[1];
        count = typeof incr === "number" ? incr : Number(incr);
      } catch {
        // Dulu fail-open total; kini fallback memori per-replika (F2).
        count = memRateCount(key);
      }
    }
    if (count > limit) {
      return c.json({ status: "error", code: "RATE_LIMITED", message: "Terlalu banyak permintaan" }, 429);
    }
    return next();
  };
}
