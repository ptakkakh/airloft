"use client";

import Link from "next/link";
import { useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import type { FlightDto, RecipientStatus, RecipientView } from "@airlock/shared";
import { MotionDialog, Reveal } from "@/components/Motion";
import { RecipientCheckCard, useRecipientCheck } from "@/components/RecipientCheck";
import { useT, type Key } from "@/lib/i18n";
import { short } from "@/lib/format";
import { solscanAccount } from "@/lib/config";
import { sound } from "@/lib/sound";
import { haptic } from "@/lib/telegram";
import type { Recipients } from "@/lib/recipients";

const STATUS: Record<RecipientStatus, { word: Key; tone: string; avatar: string }> = {
  trusted: { word: "statusTrusted", tone: "chip--good", avatar: "avatar--landed" },
  known: { word: "statusKnown", tone: "chip--plain", avatar: "" },
  new: { word: "statusNew", tone: "chip--warn", avatar: "avatar--warn" },
  blocked: { word: "statusBlocked", tone: "chip--bad", avatar: "avatar--returned" },
};

export function StatusWord({ status }: { status: RecipientStatus }) {
  const { t } = useT();
  return <span className={`chip ${STATUS[status].tone}`}>{t(STATUS[status].word)}</span>;
}

/**
 * The whole address, in groups of four. Shortened addresses are what lookalike scams live on: they copy the ends.
 * With `unlike`, the characters that differ from that address are marked.
 */
export function FullAddress({ address, unlike }: { address: string; unlike?: string }) {
  return (
    <span className="address-full mono" translate="no">
      {address.match(/.{1,4}/g)?.map((group, g) => (
        <span key={g}>{unlike ? Array.from(group).map((c, i) => (c === unlike[g * 4 + i] ? c : <mark key={i}>{c}</mark>)) : group}</span>
      ))}
    </span>
  );
}

/** One recipient in a list; the same row on the Recipients screen and in the send flow. */
export function RecipientRow({ r, onPick }: { r: RecipientView; onPick: () => void }) {
  const { t, dateTime } = useT();
  const sent = r.arrived + r.instant;
  return (
    <button type="button" className="list-item person" onClick={() => { sound("next"); onPick(); }}>
      <span className={`avatar ${STATUS[r.status].avatar}`} aria-hidden>{Array.from(r.name || r.address)[0]!.toUpperCase()}</span>
      <span className="grow person__text">
        <strong>{r.name || <span className="mono">{short(r.address, 6)}</span>}</strong>
        <span className="muted num">{sent > 0 ? `${t("arrivedCount")}: ${sent} · ${dateTime(r.lastTs)}` : r.name ? short(r.address, 6) : t("nothingArrived")}</span>
      </span>
      <StatusWord status={r.status} />
    </button>
  );
}

/** This address copies the ends of another one the sender knows. Nothing goes on until they confirm they see it. */
export function Lookalike({ address, twin, list, ack, onAck, agree }: { address: string; twin: string; list: Recipients; ack: boolean; onAck: (yes: boolean) => void; agree: Key }) {
  const { t } = useT();
  const { publicKey } = useWallet();
  const name = list.find(twin)?.name || (twin === publicKey?.toBase58() ? t("walletBal") : short(twin, 6));
  return (
    <div className="lookalike" role="alert">
      <strong>{t("lookalikeTitle").replace("{name}", name)}</strong>
      <p>{t("lookalikeBody")}</p>
      <FullAddress address={address} unlike={twin} />
      <label className="lookalike__ack"><input type="checkbox" checked={ack} onChange={(e) => onAck(e.target.checked)} /><span>{t(agree)}</span></label>
    </div>
  );
}

/** "Trust this person?" asks once, in the page, and says what trust costs. */
export function TrustQuestion({ r, list, onYes, onNo }: { r: RecipientView; list: Recipients; onYes: () => void; onNo: () => void }) {
  const { t } = useT();
  const [ack, setAck] = useState(false);
  const { limitUsd } = list.book, twin = list.twinOf(r.address);
  return (
    <div className="trust-ask" role="alertdialog" aria-labelledby="trust-q">
      <p id="trust-q">{limitUsd > 0 ? t("trustQuestion").replace("{limit}", `$${limitUsd}`) : t("trustQuestionOff")}</p>
      {twin ? <Lookalike address={r.address} twin={twin} list={list} ack={ack} onAck={setAck} agree="lookalikeTrust" /> : <FullAddress address={r.address} />}
      <div className="row" style={{ gap: 10 }}>
        <button className="btn btn--primary grow" autoFocus={!twin} disabled={!!twin && !ack} onClick={onYes}>{t("trustYes")}</button>
        <button className="btn btn--soft" onClick={onNo}>{t("trustNo")}</button>
      </div>
    </div>
  );
}

/** What the status means for the next transfer, in one sentence. */
export const statusMeaning = (r: RecipientView | undefined, limitUsd: number): Key =>
  r?.status === "trusted" ? (limitUsd > 0 ? "meansTrusted" : "meansTrustedOff")
    : r?.status === "blocked" ? "meansBlocked"
    : r?.status === "known" ? (r.earned ? "meansKnown" : "meansKnownSoon")
    : "meansNew";

/** Everything about one recipient: whose address it is, your history with it, what the agent sees, what you decided. */
export function RecipientSheet({ r, list, onClose }: { r: RecipientView | null; list: Recipients; onClose: () => void }) {
  const { t } = useT();
  // keep the last person on screen while the sheet animates out
  const [last, setLast] = useState(r);
  if (r && r !== last) setLast(r);
  const shown = r ?? last;
  return (
    <MotionDialog open={!!r} onDismiss={onClose} label={shown?.name || t("recipient")}>
      {shown && <Person key={shown.address} r={shown} list={list} onClose={onClose} />}
    </MotionDialog>
  );
}

function Person({ r, list, onClose }: { r: RecipientView; list: Recipients; onClose: () => void }) {
  const { t, dateTime } = useT();
  const [name, setName] = useState(r.name);
  const [asking, setAsking] = useState(false);
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const check = useRecipientCheck({ recipient: r.address, kind: r.kind, contact: "", ready: checking });
  const did = (ok: boolean) => { setFailed(!ok); if (ok) { haptic("light"); sound("select"); } else sound("error"); return ok; };
  const rename = () => { if (name.trim() !== r.name) did(list.save(r.address, { name })); };
  const history = r.arrived + r.cameBack + r.instant > 0;
  const canTrust = r.status === "known" && r.earned;

  return (
    <div className="person-sheet">
      <div className="sheet__grip" />
      <button className="sheet-close" aria-label={t("tourClose")} onClick={() => { rename(); onClose(); }}>×</button>
      <StatusWord status={r.status} />
      <input className="person-sheet__name" data-quiet aria-label={t("label")} placeholder={t("nameThis")} value={name} maxLength={40}
        onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
      <FullAddress address={r.address} />
      <div className="row person-sheet__links">
        <button onClick={async () => { try { await navigator.clipboard.writeText(r.address); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* clipboard blocked */ } }}>{t(copied ? "copied" : "copyAddress")}</button>
        <a href={solscanAccount(r.address)} target="_blank" rel="noreferrer">Solscan</a>
      </div>

      <dl className="kv">
        <dt>{t("arrivedCount")}</dt><dd className="num">{r.arrived + r.instant}</dd>
        {r.cameBack > 0 && <><dt>{t("cameBackCount")}</dt><dd className="num">{r.cameBack}</dd></>}
        {history && <><dt>{t("lastTransfer")}</dt><dd className="num">{dateTime(r.lastTs)}</dd></>}
      </dl>

      {asking ? (
        <TrustQuestion r={r} list={list} onNo={() => setAsking(false)} onYes={() => { if (did(list.trust(r.address, "trusted"))) setAsking(false); }} />
      ) : (
        <>
          <p className="person-sheet__meaning">{t(statusMeaning(r, list.book.limitUsd))}</p>
          <div className="person-sheet__actions">
            {canTrust && <button className="btn btn--primary" onClick={() => setAsking(true)}>{t("trustThis")}</button>}
            {r.status !== "blocked" && <Link className={`btn ${canTrust ? "btn--soft" : "btn--primary"}`} href={`/app/send?to=${r.address}`} onClick={rename}>{t("send")}</Link>}
            {r.status === "trusted" && <button className="btn btn--soft" onClick={() => did(list.trust(r.address, "none"))}>{t("untrust")}</button>}
            {r.status === "blocked"
              ? <button className="btn btn--soft" onClick={() => did(list.trust(r.address, "none"))}>{t("unblock")}</button>
              : <button className="btn btn--danger" onClick={() => did(list.trust(r.address, "blocked"))}>{t("block")}</button>}
          </div>
        </>
      )}
      <Reveal>{failed && <div className="note note--bad" role="alert" style={{ marginTop: 12 }}>{t("listNotSaved")}</div>}</Reveal>

      <div className="person-sheet__check">
        {checking ? <RecipientCheckCard state={check} /> : <button className="story-link" onClick={() => setChecking(true)}>{t("checkNow")}</button>}
        {r.saved && !history && <button className="story-link" onClick={() => { if (did(list.remove(r.address))) onClose(); }}>{t("removeFromList")}</button>}
      </div>
    </div>
  );
}

/** Under a finished transfer: the moment somebody knows whether to trust the address or never use it again. */
export function AfterTransfer({ f, list }: { f: FlightDto; list: Recipients }) {
  const { t } = useT();
  const [asking, setAsking] = useState(false);
  const r = list.find(f.recipient);
  if (!r || f.isSelf || r.status === "trusted" || r.status === "blocked") return null;
  // trust changes nothing while instant sends are off, so there is nothing to offer then
  if (f.status === "landed" && r.status === "known" && r.earned && list.book.limitUsd > 0) return asking
    ? <TrustQuestion r={r} list={list} onNo={() => setAsking(false)} onYes={() => { if (list.trust(r.address, "trusted")) { haptic("success"); sound("success"); setAsking(false); } else sound("error"); }} />
    : (
      <div className="after-transfer">
        <span>{t("nextTimeInstant")}</span>
        <button className="btn btn--soft btn--sm" onClick={() => setAsking(true)}>{t("trustThis")}</button>
      </div>
    );
  if (f.status === "cancelled" || f.status === "returned") return (
    <div className="after-transfer">
      <span>{t("neverAgain")}</span>
      <button className="btn btn--danger btn--sm" onClick={() => { sound(list.trust(r.address, "blocked") ? "select" : "error"); }}>{t("block")}</button>
    </div>
  );
  return null;
}
