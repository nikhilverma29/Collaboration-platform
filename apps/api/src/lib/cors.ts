import type { CorsOptions } from "cors";

function getAllowedOrigins(): string[] {
  const rawOrigins =
    [process.env["CLIENT_URL"], process.env["CORS_ORIGIN"]]
      .filter(Boolean)
      .join(",") || "http://localhost:5173";

  return rawOrigins
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

/**
 * Validates whether an HTTP/WebSocket Origin header is permitted.
 * Reused across Express HTTP routes and Socket.IO handshakes so cross-origin
 * cookies and Vercel preview/production deployments stay in sync.
 */
export function isOriginAllowed(origin?: string): boolean {
  // Allow requests with no origin (curl, mobile clients, server-to-server, health probes)
  if (!origin) return true;

  if (process.env["NODE_ENV"] !== "production") {
    return true;
  }

  const cleanOrigin = origin.trim().replace(/\/+$/, "");
  if (getAllowedOrigins().includes(cleanOrigin)) {
    return true;
  }

  try {
    const parsed = new URL(cleanOrigin);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname.endsWith(".vercel.app") &&
      parsed.hostname.length > ".vercel.app".length
    );
  } catch {
    return false;
  }
}

export const corsOriginHandler: Exclude<CorsOptions["origin"], boolean | string | RegExp | Array<any> | undefined> = (
  origin,
  callback
) => {
  if (isOriginAllowed(origin)) {
    callback(null, true);
    return;
  }

  callback(new Error("Not allowed by CORS"));
};
