// The sender's own list of recipients: whom they trust, whom they block, and what that means for a send.
//
// Trust is the sender's decision, never the agent's. It is offered only after two protected transfers, sent at least
// a day apart, have arrived: a scammer who gets one small payment, or several in one evening, does not earn it.
// Sending without waiting is off until the sender sets a daily limit, and that limit is shared by everyone trusted.
// Whatever is unknown (no price, no list, a damaged list) falls back to a transfer that waits.

import { cleanLabel } from "./signed.js";
import type { FlightDto } from "./types.js";

export type Trust = "none" | "trusted" | "blocked";
/** What the list says about an address: "known" = at least one transfer arrived, but the sender has not decided. */
export type RecipientStatus = "new" | "known" | "trusted" | "blocked";

export interface SavedRecipient { address: string; name: string; trust: Trust; kind: 0 | 1; addedTs: number }
/** A transfer that went out without waiting; counted against the daily limit. */
export interface InstantSend { sig: string; address: string; usd: number; ts: number }
export interface RecipientBook { v: 2; limitUsd: number; people: SavedRecipient[]; instant: InstantSend[] }

export const INSTANT_LIMITS = [0, 50, 200, 1000] as const;
export const DEFAULT_INSTANT_LIMIT = 0;
const DAY_SECS = 86_400, KEEP_INSTANT = 300;

const isAddress = (s: unknown): s is string => typeof s === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
const isTs = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;

export const emptyBook = (): RecipientBook => ({ v: 2, limitUsd: DEFAULT_INSTANT_LIMIT, people: [], instant: [] });

/**
 * Read a stored list. Entries that make no sense are dropped, so damage can only make a transfer wait.
 * Version 1 gave trust after a single transfer and had instant sends on from the start, so from it only names and
 * blocks are kept: trust and the limit have to be given again.
 */
export function parseBook(json: string | null): RecipientBook {
  let raw: (Partial<Omit<RecipientBook, "v">> & { v?: number }) | null = null;
  try { raw = json ? JSON.parse(json) : null; } catch { /* damaged: start over */ }
  if (!raw || typeof raw !== "object" || (raw.v !== 1 && raw.v !== 2)) return emptyBook();
  const old = raw.v === 1;
  const people = new Map<string, SavedRecipient>();
  for (const p of Array.isArray(raw.people) ? raw.people : []) {
    if (!p || !isAddress(p.address)) continue;
    people.set(p.address, {
      address: p.address,
      name: typeof p.name === "string" ? cleanLabel(p.name) : "",
      trust: p.trust === "blocked" || (p.trust === "trusted" && !old) ? p.trust : "none",
      kind: p.kind === 1 ? 1 : 0,
      addedTs: isTs(p.addedTs) ? p.addedTs : 0,
    });
  }
  const instant = (Array.isArray(raw.instant) ? raw.instant : [])
    .filter((s) => s && isAddress(s.address) && typeof s.sig === "string" && isTs(s.ts) && isTs(s.usd))
    .map(({ sig, address, usd, ts }) => ({ sig, address, usd, ts }));
  const limitUsd = !old && (INSTANT_LIMITS as readonly number[]).includes(raw.limitUsd as number) ? raw.limitUsd! : DEFAULT_INSTANT_LIMIT;
  return { v: 2, limitUsd, people: [...people.values()], instant };
}

/** Add an address or change its name or kind. Never touches trust. */
export function saveRecipient(book: RecipientBook, address: string, change: { name?: string; kind?: 0 | 1 }, now: number): RecipientBook {
  if (!isAddress(address)) return book;
  const old = book.people.find((p) => p.address === address);
  const next: SavedRecipient = {
    address, trust: old?.trust ?? "none", addedTs: old?.addedTs ?? now,
    name: change.name === undefined ? old?.name ?? "" : cleanLabel(change.name),
    kind: change.kind ?? old?.kind ?? 0,
  };
  return { ...book, people: [...book.people.filter((p) => p.address !== address), next] };
}

/** `earned`: see RecipientView. Without it trust is refused; blocking and taking trust back always work. */
export function setTrust(book: RecipientBook, address: string, trust: Trust, earned: boolean, now: number): RecipientBook {
  if (trust === "trusted" && !earned) return book;
  const saved = saveRecipient(book, address, {}, now);
  return { ...saved, people: saved.people.map((p) => (p.address === address ? { ...p, trust } : p)) };
}

export const removeRecipient = (book: RecipientBook, address: string): RecipientBook =>
  ({ ...book, people: book.people.filter((p) => p.address !== address) });

export const recordInstant = (book: RecipientBook, send: InstantSend): RecipientBook =>
  ({ ...book, instant: [...book.instant.filter((s) => s.sig !== send.sig), send].slice(-KEEP_INSTANT) });

/** Dollars already sent without waiting in the last 24 hours, to all trusted recipients together. */
export const instantUsedUsd = (book: RecipientBook, now: number): number =>
  book.instant.reduce((sum, s) => (s.ts > now - DAY_SECS ? sum + s.usd : sum), 0);

export interface RecipientView {
  address: string; name: string; kind: 0 | 1; status: RecipientStatus;
  /** protected transfers that arrived */
  arrived: number;
  /** two of them were sent at least a day apart, so trust may be offered */
  earned: boolean;
  /** transfers that came back: cancelled by the sender or returned by the agent */
  cameBack: number;
  /** sent without waiting */
  instant: number;
  lastTs: number;
  /** in the saved list (else known only from the transfer history) */
  saved: boolean;
}

/** Everyone on the list plus everyone the sender has already sent to, most recent first. */
export function listRecipients(book: RecipientBook, flights: Pick<FlightDto, "recipient" | "status" | "label" | "kind" | "createdTs" | "isSelf">[]): RecipientView[] {
  const out = new Map<string, RecipientView>();
  const newestArrived = new Map<string, number>();
  for (const p of book.people)
    out.set(p.address, { address: p.address, name: p.name, kind: p.kind, status: "new", arrived: 0, earned: false, cameBack: 0, instant: 0, lastTs: p.addedTs, saved: true });
  for (const f of [...flights].sort((a, b) => b.createdTs - a.createdTs)) {
    if (f.isSelf) continue;
    let r = out.get(f.recipient);
    if (!r) out.set(f.recipient, r = { address: f.recipient, name: "", kind: f.kind === 1 ? 1 : 0, status: "new", arrived: 0, earned: false, cameBack: 0, instant: 0, lastTs: f.createdTs, saved: false });
    if (!r.name && f.label) r.name = cleanLabel(f.label);
    if (f.status === "landed") {
      r.arrived++;
      // newest first, so every later one is compared with the most recent arrival
      const newest = newestArrived.get(f.recipient);
      if (newest === undefined) newestArrived.set(f.recipient, f.createdTs);
      else if (newest - f.createdTs >= DAY_SECS) r.earned = true;
    } else if (f.status !== "in_air") r.cameBack++;
    r.lastTs = Math.max(r.lastTs, f.createdTs);
  }
  for (const s of book.instant) {
    const r = out.get(s.address);
    if (r) { r.instant++; r.lastTs = Math.max(r.lastTs, s.ts); }
  }
  const trust = new Map(book.people.map((p) => [p.address, p.trust]));
  for (const r of out.values()) {
    const t = trust.get(r.address);
    r.status = t === "trusted" || t === "blocked" ? t : r.arrived > 0 ? "known" : "new";
  }
  return [...out.values()].sort((a, b) => b.lastTs - a.lastTs);
}

/**
 * Address poisoning: a scammer makes an address whose ends match one you already use, because people compare only
 * the ends. Two honest addresses sharing three characters at both ends is a one-in-billions coincidence.
 */
export function lookalikeOf(address: string, known: string[]): string | null {
  const ends = (a: string) => `${a.slice(0, 3)}…${a.slice(-3)}`.toLowerCase();
  if (!isAddress(address) || known.includes(address)) return null;
  return known.find((k) => ends(k) === ends(address)) ?? null;
}

export type SendRoute =
  | { route: "instant" }
  | { route: "wait"; why: "new" | "off" | "limit" | "price" | "funds" | "warning" }
  | { route: "blocked" };

/** How a send to this recipient goes out. Only a trusted recipient within the limit is paid without waiting. */
export function sendRoute(o: {
  status: RecipientStatus;
  /** null = the dollar value is unknown */
  amountUsd: number | null;
  usedUsd: number; limitUsd: number;
  /** the wallet alone covers it (money that came back to Airloft can only leave through a protected send) */
  inWallet: boolean;
  /** the agent sees strong warning signs on this address right now */
  warned: boolean;
}): SendRoute {
  if (o.status === "blocked") return { route: "blocked" };
  if (o.status !== "trusted") return { route: "wait", why: "new" };
  if (o.warned) return { route: "wait", why: "warning" };
  if (o.limitUsd <= 0) return { route: "wait", why: "off" };
  if (o.amountUsd === null || !Number.isFinite(o.amountUsd)) return { route: "wait", why: "price" };
  if (o.usedUsd + o.amountUsd > o.limitUsd + 1e-9) return { route: "wait", why: "limit" };
  if (!o.inWallet) return { route: "wait", why: "funds" };
  return { route: "instant" };
}
