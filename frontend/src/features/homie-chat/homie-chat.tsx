"use client";

import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Textarea } from "@ui-sdk/react/textarea";
import { useCallback, useEffect, useRef, useState } from "react";
import { sepolia } from "viem/chains";
import { ANALYTICS_SECTION_CLASS } from "@/components/ui/analytics-layout";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CopyValue, type StatusKind, StatusMark } from "../agent-seat/ledger";
import {
  type ChatReply,
  type Draft,
  type HomieStatus,
  type Job,
  MAX_MESSAGE,
  OFFLINE,
  type ProposalState,
  readChatReply,
  readJob,
  readStatus,
} from "./protocol";

const ENDPOINT = "/api/homie/chat/";
const POLL_MS = 4000;
const POLL_LIMIT_MS = 10 * 60_000;
const explorer = sepolia.blockExplorers.default.url;
const linkStyle =
  "w-fit font-medium text-foreground underline decoration-muted-foreground underline-offset-4 hover:decoration-current";

const suggestions = [
  "What can you propose right now?",
  "Open a 0.002 WETH position in the WETH/USDC pool, 600 ticks wide.",
  "What does the envelope allow for this pool?",
];

type Message =
  | { id: number; role: "visitor"; text: string }
  | { id: number; role: "notice"; text: string }
  | ({ id: number; role: "homie"; job?: Job; since: number } & ChatReply);

const errorText: Record<string, string> = {
  busy: "Homie is answering another visitor. Try again in a few seconds.",
  too_long: `Keep messages under ${MAX_MESSAGE} characters.`,
  invalid: "That message could not be sent.",
  forbidden: "This request was blocked.",
  offline:
    "Homie could not be reached. The DAO governance tab still works while the chat is offline.",
};

function describeError(body: unknown) {
  const error =
    typeof body === "object" && body !== null && "error" in body
      ? String(body.error)
      : "offline";
  if (error === "rate_limited") {
    const after =
      typeof body === "object" && body !== null && "retryAfter" in body
        ? Number(body.retryAfter)
        : 60;
    const minutes = Math.max(1, Math.ceil(after / 60));
    return `Too many messages for now. Try again in about ${minutes} min.`;
  }
  return errorText[error] ?? errorText.offline;
}

function statusLine(status: HomieStatus | null): {
  kind: StatusKind;
  label: string;
  detail: string;
} {
  if (!status) {
    return { kind: "muted", label: "Connecting", detail: "Checking Homie." };
  }
  if (!status.online) {
    return {
      kind: "halted",
      label: "Offline",
      detail:
        "Homie's chat is offline right now. You can still review proposals and vote in DAO governance.",
    };
  }
  if (status.armed) {
    const left = status.proposalsLeft;
    return {
      kind: "done",
      label: "Online",
      detail: left
        ? `Homie can submit proposals: ${left.hour} left this hour, ${left.day} today.`
        : "Homie can submit proposals.",
    };
  }
  return {
    kind: "pending",
    label: "Online, drafts only",
    detail: `Homie answers and checks drafts against the live envelope, but cannot submit proposals yet${status.reason ? `: ${status.reason}` : ""}.`,
  };
}

const sentence = (value: string) =>
  `${value.charAt(0).toUpperCase()}${value.slice(1)}${/[.!?]$/.test(value) ? "" : "."}`;

function TxLink({ hash, children }: { hash?: string; children: string }) {
  if (!hash) return null;
  return (
    <a
      className={linkStyle}
      href={`${explorer}/tx/${hash}`}
      target="_blank"
      rel="noreferrer"
    >
      {children}
    </a>
  );
}

function DraftCard({ draft }: { draft: Draft }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">
          Proposal draft
        </p>
        <StatusMark kind={draft.ok ? "done" : "halted"}>
          {!draft.ok
            ? "Rejected"
            : draft.envelope
              ? "Passes the live envelope check"
              : "Passes the planner checks"}
        </StatusMark>
      </div>
      {draft.summary ? <p className="text-sm">{draft.summary}</p> : null}
      {draft.wethAmount || draft.tickLower !== undefined ? (
        <dl className="grid grid-cols-2 gap-3 text-sm">
          {draft.wethAmount ? (
            <div>
              <dt className="text-xs text-muted-foreground">WETH</dt>
              <dd className="mt-1 font-medium tabular-nums">
                {draft.wethAmount}
              </dd>
            </div>
          ) : null}
          {draft.tickLower !== undefined && draft.tickUpper !== undefined ? (
            <div>
              <dt className="text-xs text-muted-foreground">Ticks</dt>
              <dd className="mt-1 font-medium tabular-nums">
                {draft.tickLower} to {draft.tickUpper}
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {draft.problems.length ? (
        <ul className="list-disc space-y-1 pl-5 text-sm text-error-ink">
          {draft.problems.map((problem) => (
            <li key={problem}>{sentence(problem)}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const jobLabel: Record<Job["status"], string> = {
  queued: "Signing the proposal",
  attesting: "Recording the ML-DSA signature on chain",
  proposing: "Creating the proposal",
  done: "Proposal created",
  failed: "Submission failed",
};

function ProposalCard({
  proposal,
  job,
  stalled,
  onShowGovernance,
}: {
  proposal: ProposalState;
  job?: Job;
  stalled: boolean;
  onShowGovernance: () => void;
}) {
  if (proposal.status === "not_submitted") {
    return (
      <div className="flex flex-col gap-1 text-sm">
        <StatusMark kind="muted">Not submitted</StatusMark>
        <p className="text-muted-foreground">{sentence(proposal.reason)}</p>
      </div>
    );
  }
  const status = job?.status ?? "queued";
  const kind: StatusKind =
    status === "done" ? "done" : status === "failed" ? "halted" : "pending";
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3 text-sm">
      <StatusMark kind={kind}>{jobLabel[status]}</StatusMark>
      {status === "failed" && job?.error ? (
        <p className="text-error-ink">{job.error}</p>
      ) : null}
      {stalled && status !== "done" && status !== "failed" ? (
        <p className="text-muted-foreground">
          This is taking longer than usual. The transactions below show where it
          stands.
        </p>
      ) : null}
      {job?.proposalId ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">Proposal ID</span>
          <CopyValue
            label="proposal ID"
            value={job.proposalId}
            display={`${job.proposalId.slice(0, 8)}…${job.proposalId.slice(-6)}`}
          />
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <TxLink hash={job?.attestTx}>attestPQ transaction</TxLink>
        <TxLink hash={job?.proposeTx}>Proposal transaction</TxLink>
        {status === "done" ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onShowGovernance}
          >
            See it in DAO governance
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function HomieChat({
  onShowGovernance,
}: {
  onShowGovernance: () => void;
}) {
  const [status, setStatus] = useState<HomieStatus | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const nextId = useRef(0);
  const log = useRef<HTMLDivElement>(null);

  const refreshStatus = useCallback(async () => {
    try {
      const res = await fetch(ENDPOINT, { cache: "no-store" });
      setStatus(res.ok ? readStatus(await res.json()) : OFFLINE);
    } catch {
      setStatus(OFFLINE);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const messageCount = messages.length;
  useEffect(() => {
    if (messageCount === 0 && !sending) return;
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [messageCount, sending]);

  const pending = messages.flatMap((m) =>
    m.role === "homie" &&
    m.proposal?.status === "submitting" &&
    m.job?.status !== "done" &&
    m.job?.status !== "failed" &&
    Date.now() - m.since < POLL_LIMIT_MS
      ? [{ id: m.id, jobId: m.proposal.jobId }]
      : [],
  );
  const pendingKey = pending.map((p) => `${p.id}:${p.jobId}`).join(",");

  useEffect(() => {
    if (!pendingKey) return;
    const jobs = pendingKey.split(",").map((entry) => {
      const [id, jobId] = entry.split(":");
      return { id: Number(id), jobId };
    });
    const timer = setInterval(async () => {
      for (const { id, jobId } of jobs) {
        try {
          const res = await fetch(
            `${ENDPOINT}?job=${encodeURIComponent(jobId)}`,
            { cache: "no-store" },
          );
          const job = res.ok ? readJob(await res.json()) : null;
          if (!job) continue;
          setMessages((current) =>
            current.map((m) =>
              m.id === id && m.role === "homie" ? { ...m, job } : m,
            ),
          );
          if (job.status === "done") void refreshStatus();
        } catch {}
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [pendingKey, refreshStatus]);

  const online = status?.online === true;

  async function send(value: string) {
    const message = value.trim();
    if (!message || sending || !online) return;
    const add = (entry: Message) => setMessages((m) => [...m, entry]);
    add({ id: nextId.current++, role: "visitor", text: message });
    setInput("");
    setSending(true);
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message }),
      });
      const body: unknown = await res.json().catch(() => null);
      const reply = res.ok ? readChatReply(body) : null;
      if (reply) {
        add({
          id: nextId.current++,
          role: "homie",
          since: Date.now(),
          ...reply,
        });
        if (reply.proposal) void refreshStatus();
      } else {
        add({
          id: nextId.current++,
          role: "notice",
          text: describeError(body),
        });
        if (res.status >= 502) void refreshStatus();
      }
    } catch {
      add({ id: nextId.current++, role: "notice", text: errorText.offline });
    } finally {
      setSending(false);
    }
  }

  const line = statusLine(status);

  return (
    <section aria-label="Chat with Homie" className="flex flex-col gap-4">
      <div
        className={cn(
          ANALYTICS_SECTION_CLASS,
          "flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between",
        )}
      >
        <div className="flex max-w-[64ch] flex-col gap-1 text-sm">
          <p className="font-medium">
            Ask Homie, the agent with a seat in Everstrat DAO, to open a Uniswap
            v3 position for the DAO.
          </p>
          <p className="text-muted-foreground">
            Homie picks the amount and range. The DAO's on-chain envelope checks
            the draft before anything is signed, and every proposal still passes
            the guardians' veto window on Sepolia.
          </p>
        </div>
        <div className="flex shrink-0 flex-col gap-1 sm:items-end">
          <StatusMark kind={line.kind}>{line.label}</StatusMark>
          {status && !online ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => void refreshStatus()}
            >
              Check again
            </Button>
          ) : null}
        </div>
      </div>
      <p
        role={status && !online ? "alert" : "status"}
        className={cn(
          "px-1 text-sm",
          status && !online ? "text-error-ink" : "text-muted-foreground",
        )}
      >
        {line.detail}
      </p>

      <div
        ref={log}
        role="log"
        aria-label="Conversation with Homie"
        aria-live="polite"
        className={cn(
          ANALYTICS_SECTION_CLASS,
          "flex max-h-[32rem] min-h-48 flex-col gap-3 overflow-y-auto p-4",
        )}
      >
        {messages.length === 0 ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">Try one of these:</p>
            <div className="flex flex-wrap gap-2">
              {suggestions.map((suggestion) => (
                <Button
                  key={suggestion}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-auto min-h-8 py-1.5 text-left whitespace-normal"
                  disabled={!online || sending}
                  onClick={() => void send(suggestion)}
                >
                  {suggestion}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        {messages.map((m) =>
          m.role === "visitor" ? (
            <p
              key={m.id}
              className="max-w-[85%] self-end rounded-2xl bg-brand px-3 py-2 text-sm whitespace-pre-wrap text-brand-foreground"
            >
              <span className="sr-only">You: </span>
              {m.text}
            </p>
          ) : m.role === "notice" ? (
            <p
              key={m.id}
              role="alert"
              className="self-start px-1 text-sm text-error-ink"
            >
              {m.text}
            </p>
          ) : (
            <div
              key={m.id}
              className="flex max-w-[92%] flex-col gap-2 self-start"
            >
              <p className="rounded-2xl bg-card px-3 py-2 text-sm whitespace-pre-wrap">
                <span className="sr-only">Homie: </span>
                {m.reply}
              </p>
              {m.draft ? <DraftCard draft={m.draft} /> : null}
              {m.proposal ? (
                <ProposalCard
                  proposal={m.proposal}
                  job={m.job}
                  stalled={Date.now() - m.since > POLL_LIMIT_MS}
                  onShowGovernance={onShowGovernance}
                />
              ) : null}
            </div>
          ),
        )}
        {sending ? (
          <StatusMark kind="pending" className="self-start">
            Homie is replying
          </StatusMark>
        ) : null}
      </div>

      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void send(input);
        }}
      >
        <Field name="message" disabled={!online}>
          <FieldLabel className="sr-only">Message Homie</FieldLabel>
          <Textarea
            value={input}
            onValueChange={setInput}
            maxLength={MAX_MESSAGE}
            rows={2}
            autoResize
            submitShortcut="enter"
            onSubmit={(value) => void send(value)}
            placeholder={
              online
                ? "Ask about the pool, or ask for a position"
                : "Chat is offline"
            }
            className="max-h-40 min-h-16 w-full resize-none rounded-xl border border-control-border bg-card px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring data-disabled:opacity-60"
          />
        </Field>
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground tabular-nums">
            {input.length}/{MAX_MESSAGE} · Enter sends, Shift+Enter adds a line
          </span>
          <Button
            type="submit"
            size="sm"
            variant="brand"
            disabled={!online || sending || input.trim() === ""}
          >
            Send
          </Button>
        </div>
      </form>
    </section>
  );
}
