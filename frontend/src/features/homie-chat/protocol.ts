// Shapes shared by the chat panel and the /api/homie/chat route. The route passes on only these
// fields from the agent's gateway, after checking each one.

export const MAX_MESSAGE = 600;

export type Draft = {
  ok: boolean;
  envelope: boolean;
  summary?: string;
  wethAmount?: string;
  tickLower?: number;
  tickUpper?: number;
  problems: string[];
};

export type ProposalState =
  | { status: "submitting"; jobId: string }
  | { status: "not_submitted"; reason: string };

export type ChatReply = {
  reply: string;
  draft?: Draft;
  proposal?: ProposalState;
};

export type ChatError =
  | "rate_limited"
  | "busy"
  | "too_long"
  | "invalid"
  | "forbidden"
  | "offline";

export type JobStatus =
  | "queued"
  | "attesting"
  | "proposing"
  | "done"
  | "failed";

export type Job = {
  status: JobStatus;
  attestTx?: string;
  proposeTx?: string;
  proposalId?: string;
  error?: string;
};

export type HomieStatus = {
  online: boolean;
  armed: boolean;
  reason: string | null;
  proposalsLeft: { hour: number; day: number } | null;
};

export const OFFLINE: HomieStatus = {
  online: false,
  armed: false,
  reason: null,
  proposalsLeft: null,
};

const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TX_HASH = /^0x[0-9a-f]{64}$/i;
const JOB_STATUSES: readonly JobStatus[] = [
  "queued",
  "attesting",
  "proposing",
  "done",
  "failed",
];

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const text = (value: unknown, max = 2000): string | undefined =>
  typeof value === "string" ? value.slice(0, max) : undefined;
const count = (value: unknown): number | undefined =>
  Number.isInteger(value) ? (value as number) : undefined;

export const isJobId = (value: string) => JOB_ID.test(value);

function readDraft(value: unknown): Draft | undefined {
  const draft = record(value);
  if (!draft || typeof draft.ok !== "boolean") return undefined;
  const problems = Array.isArray(draft.problems)
    ? draft.problems.flatMap((p) => text(p, 300) ?? []).slice(0, 8)
    : [];
  return {
    ok: draft.ok,
    envelope: draft.envelope === true,
    summary: text(draft.summary, 400),
    wethAmount: text(draft.wethAmount, 40),
    tickLower: count(draft.tickLower),
    tickUpper: count(draft.tickUpper),
    problems,
  };
}

function readProposal(value: unknown): ProposalState | undefined {
  const proposal = record(value);
  if (!proposal) return undefined;
  if (
    proposal.status === "submitting" &&
    typeof proposal.jobId === "string" &&
    isJobId(proposal.jobId)
  ) {
    return { status: "submitting", jobId: proposal.jobId };
  }
  if (proposal.status === "not_submitted") {
    return {
      status: "not_submitted",
      reason: text(proposal.reason, 300) ?? "not submitted",
    };
  }
  return undefined;
}

export function readChatReply(value: unknown): ChatReply | null {
  const body = record(value);
  const reply = text(body?.reply, 4000);
  if (!body || reply === undefined) return null;
  const draft = readDraft(body.draft);
  const proposal = readProposal(body.proposal);
  return {
    reply,
    ...(draft && { draft }),
    ...(proposal && { proposal }),
  };
}

export function readJob(value: unknown): Job | null {
  const job = record(value);
  const status = JOB_STATUSES.find((s) => s === job?.status);
  if (!job || !status) return null;
  const hash = (v: unknown) =>
    typeof v === "string" && TX_HASH.test(v) ? v : undefined;
  return {
    status,
    attestTx: hash(job.attestTx),
    proposeTx: hash(job.proposeTx),
    proposalId:
      typeof job.proposalId === "string" && /^\d{1,90}$/.test(job.proposalId)
        ? job.proposalId
        : undefined,
    error: text(job.error, 300),
  };
}

/** The gateway's /health answer, as the route reads it. */
export function readHealth(value: unknown): HomieStatus {
  const body = record(value);
  return body?.ok === true ? readStatus({ ...body, online: true }) : OFFLINE;
}

/** The route's status answer, as the chat panel reads it. */
export function readStatus(value: unknown): HomieStatus {
  const body = record(value);
  if (body?.online !== true) return OFFLINE;
  const left = record(body.proposalsLeft);
  const hour = count(left?.hour);
  const day = count(left?.day);
  return {
    online: true,
    armed: body.armed === true,
    reason: text(body.reason, 300) ?? null,
    proposalsLeft:
      hour !== undefined && day !== undefined ? { hour, day } : null,
  };
}

/** Requests per key within a sliding window. */
export class SlidingWindow {
  private hits = new Map<string, number[]>();

  constructor(
    private limit: number,
    private ms: number,
  ) {}

  take(
    key: string,
    now = Date.now(),
  ): { ok: true } | { ok: false; retryAfter: number } {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.ms);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return {
        ok: false,
        retryAfter: Math.ceil((recent[0] + this.ms - now) / 1000),
      };
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 5000) {
      for (const [k, times] of this.hits) {
        if (!times.some((t) => now - t < this.ms)) this.hits.delete(k);
      }
    }
    return { ok: true };
  }
}
