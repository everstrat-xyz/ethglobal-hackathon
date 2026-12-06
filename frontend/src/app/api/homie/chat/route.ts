import { createHmac } from "node:crypto";
import { request as requestHttps } from "node:https";
import { Readable } from "node:stream";
import {
  type ChatError,
  type HomieStatus,
  isJobId,
  MAX_MESSAGE,
  OFFLINE,
  readChatReply,
  readHealth,
  readJob,
  SlidingWindow,
} from "@/features/homie-chat/protocol";

// The agent's gateway answers within 50 seconds or gives up, so one minute covers a chat turn.
export const maxDuration = 60;

const CHAT_TIMEOUT_MS = 55_000;
const READ_TIMEOUT_MS = 8_000;
const STATUS_TTL_MS = 15_000;

// A first line of defence per server instance. The gateway on the VM keeps the limits that count.
const perVisitor = new SlidingWindow(6, 10 * 60_000);
const everyone = new SlidingWindow(60, 60 * 60_000);
let statusCache: { at: number; body: HomieStatus } | null = null;

function gateway() {
  const url = process.env.HOMIE_CHAT_URL;
  const token = process.env.HOMIE_CHAT_TOKEN;
  const ca = process.env.HOMIE_CHAT_CA;
  return url && token
    ? {
        url: url.replace(/\/+$/, ""),
        token,
        ca: ca && Buffer.from(ca, "base64"),
      }
    : null;
}

type Gateway = NonNullable<ReturnType<typeof gateway>>;

function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store", ...headers },
  });
}

function fail(error: ChatError, status: number, retryAfter?: number) {
  return retryAfter
    ? json({ error, retryAfter }, status, { "retry-after": String(retryAfter) })
    : json({ error }, status);
}

function upstream(g: Gateway, path: string, timeout: number, body?: unknown) {
  const url = g.url + path;
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const options = {
    method: payload === undefined ? "GET" : "POST",
    headers: {
      authorization: `Bearer ${g.token}`,
      ...(payload !== undefined && { "content-type": "application/json" }),
    },
    signal: AbortSignal.timeout(timeout),
  };

  if (!g.ca)
    return fetch(url, { ...options, body: payload, cache: "no-store" });

  return new Promise<Response>((resolve, reject) => {
    const req = requestHttps(url, { ...options, ca: g.ca }, (res) => {
      const status = res.statusCode ?? 502;
      const retryAfter = res.headers["retry-after"];
      const headers = retryAfter ? { "retry-after": retryAfter } : undefined;
      const stream = Readable.toWeb(res) as ReadableStream<Uint8Array>;
      resolve(new Response(stream, { status, headers }));
    });
    req.once("error", reject);
    req.end(payload);
  });
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const host =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function visitorKey(request: Request, secret: string) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown";
  return createHmac("sha256", secret).update(ip).digest("hex").slice(0, 32);
}

export async function GET(request: Request) {
  const g = gateway();
  if (!g) return json(OFFLINE);

  const job = new URL(request.url).searchParams.get("job");
  if (job !== null) {
    if (!isJobId(job)) return fail("invalid", 400);
    try {
      const res = await upstream(g, `/jobs/${job}`, READ_TIMEOUT_MS);
      const body = res.ok ? readJob(await res.json()) : null;
      return body ? json(body) : fail("offline", 502);
    } catch {
      return fail("offline", 502);
    }
  }

  if (statusCache && Date.now() - statusCache.at < STATUS_TTL_MS) {
    return json(statusCache.body);
  }
  let body = OFFLINE;
  try {
    const res = await upstream(g, "/health", READ_TIMEOUT_MS);
    if (res.ok) body = readHealth(await res.json());
  } catch {}
  statusCache = { at: Date.now(), body };
  return json(body);
}

export async function POST(request: Request) {
  const g = gateway();
  if (!g) return fail("offline", 503);
  if (!sameOrigin(request)) return fail("forbidden", 403);

  const raw = await request.text();
  if (raw.length > 8 * MAX_MESSAGE) return fail("too_long", 413);
  let message = "";
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null && "message" in parsed) {
      message = typeof parsed.message === "string" ? parsed.message.trim() : "";
    }
  } catch {}
  if (!message) return fail("invalid", 400);
  if (message.length > MAX_MESSAGE) return fail("too_long", 413);

  const client = visitorKey(request, g.token);
  for (const [window, key] of [
    [perVisitor, client],
    [everyone, "all"],
  ] as const) {
    const verdict = window.take(key);
    if (!verdict.ok) return fail("rate_limited", 429, verdict.retryAfter);
  }

  let res: Response;
  try {
    res = await upstream(g, "/chat", CHAT_TIMEOUT_MS, { message, client });
  } catch {
    return fail("offline", 504);
  }
  const body: unknown = await res.json().catch(() => null);
  if (res.status === 429) {
    const after = Number(res.headers.get("retry-after")) || 60;
    return fail("rate_limited", 429, after);
  }
  if (res.status === 503) return fail("busy", 503, 20);
  if (res.status === 413) return fail("too_long", 413);
  if (res.status === 400) return fail("invalid", 400);
  const reply = res.ok ? readChatReply(body) : null;
  if (!reply) return fail("offline", 502);
  if (reply.proposal) statusCache = null;
  return json(reply);
}
