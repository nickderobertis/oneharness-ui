import { randomBytes, timingSafeEqual } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";
import {
  type BridgeStreamFrame,
  bridgeResponseSchema,
  bridgeRoutes,
  bridgeStreamFrameSchema,
  bridgeWebUser,
} from "@oneharness-ui/ipc-contract";
import { z } from "zod";
import { readEnvironment } from "./environment.ts";
import { authorizationSchema, BridgeService } from "./service.ts";

const MAX_REQUEST_BYTES = 64 * 1024;
const MAX_COOKIE_BYTES = 4096;
const MAX_AUTHORIZATION_HEADER_BYTES = 1024;
const SESSION_COOKIE = "oneharness_ui_capability";
const DEFAULT_UI_ORIGIN = "http://127.0.0.1:3000";
export const WEB_DEFAULT_PORT = 4173;
export const webHostnameSchema = z.union([
  z.literal("127.0.0.1"),
  z
    .ipv4()
    .refine(
      (value) =>
        value.startsWith("10.") ||
        value.startsWith("192.168.") ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(value),
      "host must be loopback or a private LAN IPv4 address",
    ),
]);
const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
} as const;

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

class RequestTooLargeError extends Error {}

// A watched run can stay quiet for as long as its model thinks. A blank line
// this often keeps such a stream moving: some clients (WebKit among them) hold
// the tail of a response until more bytes follow it, and Bun closes a response
// that sends nothing for ten seconds.
export const WATCH_KEEPALIVE_MS = 1_000;
const KEEPALIVE = Symbol("keepalive");

/// Stream one conversation as newline-delimited contract frames. The response
/// body ends as soon as the reader cancels, so a closed tab or a navigated-away
/// view stops the sidecar's upstream watcher too.
function watchResponse(
  service: BridgeService,
  input: unknown,
  presentedAuthorization: string,
  headers: Readonly<Record<string, string>>,
  signal: AbortSignal,
): Response {
  // A reader that cancels ends the watch itself, whether or not the request's
  // own signal reports the disconnect first, so the return below can settle.
  const stop = new AbortController();
  if (signal.aborted) stop.abort();
  else signal.addEventListener("abort", () => stop.abort(), { once: true });
  const frames = service.watch(input, presentedAuthorization, stop.signal);
  const encoder = new TextEncoder();
  let pending: Promise<IteratorResult<BridgeStreamFrame>> | undefined;
  return new Response(
    new ReadableStream<Uint8Array>({
      async cancel() {
        stop.abort();
        await frames.return(undefined);
      },
      async pull(controller) {
        pending ??= frames.next();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const next = await Promise.race([
          pending,
          new Promise<typeof KEEPALIVE>((wake) => {
            timer = setTimeout(() => wake(KEEPALIVE), WATCH_KEEPALIVE_MS);
          }),
        ]).finally(() => clearTimeout(timer));
        if (next === KEEPALIVE) {
          controller.enqueue(encoder.encode("\n"));
          return;
        }
        pending = undefined;
        if (next.done) {
          controller.close();
          return;
        }
        controller.enqueue(
          encoder.encode(`${JSON.stringify(bridgeStreamFrameSchema.parse(next.value))}\n`),
        );
      },
    }),
    {
      headers: {
        ...headers,
        "Cache-Control": "no-store",
        "Content-Type": "application/x-ndjson",
      },
    },
  );
}

async function readBoundedJson(request: Request): Promise<unknown> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    const length = Number(declaredLength);
    if (!Number.isSafeInteger(length) || length < 0) throw new SyntaxError("Invalid length");
    if (length > MAX_REQUEST_BYTES) throw new RequestTooLargeError();
  }
  if (!request.body) throw new SyntaxError("Missing body");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  let bytes = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    bytes += chunk.value.byteLength;
    if (bytes > MAX_REQUEST_BYTES) {
      await reader.cancel();
      throw new RequestTooLargeError();
    }
    body += decoder.decode(chunk.value, { stream: true });
  }
  body += decoder.decode();
  return JSON.parse(body);
}

function cookieAuthorization(request: Request): string | undefined {
  const header = request.headers.get("cookie");
  if (!header || Buffer.byteLength(header) > MAX_COOKIE_BYTES) return undefined;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== SESSION_COOKIE) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function localOrigin(value: string): string {
  try {
    const origin = new URL(value);
    if (
      origin.protocol !== "http:" ||
      (origin.hostname !== "127.0.0.1" && origin.hostname !== "localhost") ||
      origin.username ||
      origin.password ||
      origin.origin !== value
    ) {
      throw new Error("not a plain loopback origin");
    }
    return origin.origin;
  } catch {
    throw new Error("The development UI origin must be a plain HTTP loopback origin");
  }
}

export function startServer(
  port = 4317,
  expectedAuthorization: string,
  expectedOrigin = DEFAULT_UI_ORIGIN,
): ReturnType<typeof Bun.serve> {
  const authorization = authorizationSchema.parse(expectedAuthorization);
  const uiOrigin = localOrigin(expectedOrigin);
  const service = new BridgeService(readEnvironment(), authorization);
  return Bun.serve({
    hostname: "127.0.0.1",
    port,
    async fetch(request) {
      const origin = request.headers.get("origin");
      const accessControlOrigin = origin === uiOrigin ? uiOrigin : "null";
      const headers = {
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Headers": "content-type",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Origin": accessControlOrigin,
        "Content-Type": "application/json",
        Vary: "Origin",
      };
      const path = new URL(request.url).pathname;
      if (request.method === "OPTIONS") {
        return new Response(null, { headers, status: accessControlOrigin === "null" ? 403 : 204 });
      }
      if (request.method === "GET" && path === "/health") {
        return Response.json({ status: "ok" }, { headers });
      }
      if (request.method === "GET" && path === "/session") {
        if (accessControlOrigin === "null") {
          return Response.json({ error: "Forbidden origin" }, { headers, status: 403 });
        }
        return new Response(null, {
          headers: {
            ...headers,
            "Set-Cookie": `${SESSION_COOKIE}=${encodeURIComponent(authorization)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=300`,
          },
          status: 204,
        });
      }
      const watching = request.method === "POST" && path === bridgeRoutes.watch;
      if (request.method !== "POST" || (path !== bridgeRoutes.invoke && !watching)) {
        return Response.json({ error: "Not found" }, { headers, status: 404 });
      }
      if (accessControlOrigin === "null") {
        return Response.json({ error: "Forbidden origin" }, { headers, status: 403 });
      }
      // Enforce the short-lived server-side capability before parsing or
      // dispatching any conversation request.
      const presentedAuthorization = cookieAuthorization(request);
      if (!service.isAuthorized(presentedAuthorization)) {
        return Response.json({ error: "Unauthorized" }, { headers, status: 401 });
      }
      let input: unknown;
      try {
        input = await readBoundedJson(request);
      } catch (error) {
        if (error instanceof RequestTooLargeError) {
          return Response.json({ error: "Request too large" }, { headers, status: 413 });
        }
        return Response.json({ error: "Malformed JSON" }, { headers, status: 400 });
      }
      if (watching) {
        return watchResponse(service, input, presentedAuthorization, headers, request.signal);
      }
      const response = bridgeResponseSchema.parse(
        await service.handle(input, presentedAuthorization),
      );
      return Response.json(response, { headers });
    },
  });
}

function isPermittedWebOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) return false;
  try {
    const requestUrl = new URL(request.url);
    const originUrl = new URL(origin);
    return (
      originUrl.protocol === "http:" &&
      webHostnameSchema.safeParse(originUrl.hostname).success &&
      originUrl.origin === requestUrl.origin
    );
  } catch {
    return false;
  }
}

function hasWebAccess(request: Request, expectedToken: string): boolean {
  const header = request.headers.get("authorization");
  if (!header || Buffer.byteLength(header) > MAX_AUTHORIZATION_HEADER_BYTES) return false;
  const prefix = "Basic ";
  if (!header.startsWith(prefix)) return false;
  try {
    const decoded = Buffer.from(header.slice(prefix.length), "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    if (separator < 0 || decoded.slice(0, separator) !== bridgeWebUser) return false;
    const presented = Buffer.from(decoded.slice(separator + 1));
    const expected = Buffer.from(expectedToken);
    return presented.length === expected.length && timingSafeEqual(presented, expected);
  } catch {
    return false;
  }
}

async function staticResponse(root: string, pathname: string): Promise<Response> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  if (decoded.includes("\0") || decoded.includes("\\")) {
    return new Response("Bad request", { status: 400 });
  }
  const requested = decoded.endsWith("/") ? `${decoded}index.html` : decoded;
  const candidate = resolve(root, `.${requested}`);
  const local = relative(root, candidate);
  if (local === ".." || local.startsWith(`..${sep}`) || isAbsolute(local)) {
    return new Response("Not found", { status: 404 });
  }
  try {
    const [canonical, metadata] = await Promise.all([realpath(candidate), stat(candidate)]);
    const canonicalLocal = relative(root, canonical);
    if (
      !metadata.isFile() ||
      canonicalLocal === ".." ||
      canonicalLocal.startsWith(`..${sep}`) ||
      isAbsolute(canonicalLocal)
    ) {
      return new Response("Not found", { status: 404 });
    }
    return new Response(Bun.file(canonical), {
      headers: {
        ...SECURITY_HEADERS,
        "Content-Type":
          CONTENT_TYPES[extname(canonical).toLowerCase()] ?? "application/octet-stream",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}

export async function startWebServer({
  accessToken,
  hostname = "127.0.0.1",
  port,
  staticDirectory,
}: {
  accessToken: string;
  hostname?: string;
  port: number;
  staticDirectory: string;
}): Promise<ReturnType<typeof Bun.serve>> {
  const authorization = authorizationSchema.parse(randomBytes(32).toString("base64url"));
  const expectedAccessToken = authorizationSchema.parse(accessToken);
  const root = await realpath(staticDirectory);
  if (!(await stat(root)).isDirectory()) throw new Error("web UI path must be a directory");
  const service = new BridgeService(readEnvironment(), authorization);
  return Bun.serve({
    hostname,
    port,
    async fetch(request) {
      const url = new URL(request.url);
      const jsonHeaders = { ...SECURITY_HEADERS, "Content-Type": "application/json" };
      if (request.method === "GET" && url.pathname === bridgeRoutes.health) {
        return Response.json({ status: "ok" }, { headers: jsonHeaders });
      }
      // Static assets and bridge actions share this server-side Basic auth
      // gate; no conversation data is read before it succeeds.
      if (!hasWebAccess(request, expectedAccessToken)) {
        return new Response("Authentication required", {
          headers: { ...SECURITY_HEADERS, "WWW-Authenticate": 'Basic realm="oneharness UI"' },
          status: 401,
        });
      }
      if (url.pathname === bridgeRoutes.invoke || url.pathname === bridgeRoutes.watch) {
        if (request.method !== "POST") {
          return Response.json(
            { error: "Method not allowed" },
            { headers: jsonHeaders, status: 405 },
          );
        }
        if (!isPermittedWebOrigin(request)) {
          return Response.json(
            { error: "Forbidden origin" },
            { headers: jsonHeaders, status: 403 },
          );
        }
        let input: unknown;
        try {
          input = await readBoundedJson(request);
        } catch (error) {
          const status = error instanceof RequestTooLargeError ? 413 : 400;
          const message = status === 413 ? "Request too large" : "Malformed JSON";
          return Response.json({ error: message }, { headers: jsonHeaders, status });
        }
        if (url.pathname === bridgeRoutes.watch) {
          return watchResponse(service, input, authorization, SECURITY_HEADERS, request.signal);
        }
        const response = bridgeResponseSchema.parse(await service.handle(input, authorization));
        return Response.json(response, { headers: jsonHeaders });
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response("Method not allowed", { headers: SECURITY_HEADERS, status: 405 });
      }
      const response = await staticResponse(root, url.pathname);
      return request.method === "HEAD"
        ? new Response(null, { headers: response.headers, status: response.status })
        : response;
    },
  });
}
