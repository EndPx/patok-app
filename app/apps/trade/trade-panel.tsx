"use client";

import { getIdentityToken, usePrivy } from "@privy-io/react-auth";
import { useWallets } from "@privy-io/react-auth/solana";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useWalletSession } from "../wallet/wallet-provider";
import { assetByMint } from "@/lib/domain/assets";
import { formatUnits, parseDecimalToAtomic } from "@/lib/domain/atomic";
import {
  QuoteRequestError, quoteExpiry, readBrokerageReadiness, tradePair,
  type BrokerageReadiness, type QuoteProof, type Side, type TradeCredentials,
} from "./brokerage-client";
import styles from "./trade.module.css";

export function TradePanel({ initialSide }: { initialSide: Side }) {
  const session = useWalletSession();
  return session.configured ? <PrivyTradePanel initialSide={initialSide} /> : <TradeForm initialSide={initialSide} />;
}

function PrivyTradePanel({ initialSide }: { initialSide: Side }) {
  const session = useWalletSession();
  const { user, getAccessToken } = usePrivy();
  const { ready, wallets } = useWallets();
  const owner = session.address;
  const matched = ready && Boolean(owner && wallets.some((wallet) => wallet.address === owner));

  async function credentials(): Promise<TradeCredentials> {
    const [accessToken, identityToken] = await Promise.all([getAccessToken(), getIdentityToken()]);
    if (!accessToken || !identityToken) throw new Error("Sign in again to verify your wallet.");
    return { accessToken, identityToken };
  }

  return (
    <TradeForm key={`${user?.id ?? "guest"}:${owner ?? ""}`} initialSide={initialSide}
      owner={matched ? owner : undefined} credentials={credentials}
      walletAction={!session.ready || (session.authenticated && !ready) ? (
        <p role="status">Checking your wallet…</p>
      ) : !session.authenticated ? (
        <button className={styles.primary} type="button" onClick={() => session.login()}>Sign in to trade</button>
      ) : (
        <Link href="/apps/wallet" className={styles.secondary}>Check your wallet</Link>
      )} />
  );
}

function TradeForm({ initialSide, owner, credentials, walletAction }: {
  initialSide: Side;
  owner?: string;
  credentials?: () => Promise<TradeCredentials>;
  walletAction?: React.ReactNode;
}) {
  const [side, setSide] = useState(initialSide);
  const [amount, setAmount] = useState("");
  const [minimum, setMinimum] = useState("");
  const [proof, setProof] = useState<QuoteProof | null>(null);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [readiness, setReadiness] = useState<BrokerageReadiness>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const inFlight = useRef(false);
  const currentOwner = useRef(owner);
  const quoteKey = useRef<string | null>(null);
  const pair = tradePair(side);

  useEffect(() => {
    const controller = new AbortController();
    setReadiness({ kind: "loading" });
    void readBrokerageReadiness(controller.signal).then((state) => {
      if (!controller.signal.aborted) setReadiness(state);
    }).catch(() => {
      if (!controller.signal.aborted) setReadiness({ kind: "error" });
    });
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    currentOwner.current = owner;
    quoteKey.current = null;
    setProof(null);
    dialog.current?.close();
    return () => { currentOwner.current = undefined; };
  }, [owner]);

  useEffect(() => {
    if (!proof) return;
    const remaining = proof.expired ? 0 : quoteExpiry(proof) - Date.now();
    setExpired(remaining <= 0);
    dialog.current?.showModal();
    if (remaining <= 0) return;
    const timer = setTimeout(() => setExpired(true), Math.min(remaining, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [proof]);

  function clearQuote() {
    quoteKey.current = null;
    setProof(null);
    setError("");
  }

  function selectSide(next: Side) {
    if (inFlight.current || next === side) return;
    setSide(next);
    setAmount("");
    setMinimum("");
    clearQuote();
  }

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!owner || !credentials || readiness.kind !== "ready" || inFlight.current) return;
    setError("");
    setProof(null);
    inFlight.current = true;
    setBusy(true);
    try {
      const amountAtomic = parseDecimalToAtomic(amount, pair.input.decimals).toString();
      const minOutAtomic = parseDecimalToAtomic(minimum, pair.output.decimals).toString();
      const auth = await credentials();
      if (currentOwner.current !== owner) return;
      quoteKey.current ??= crypto.randomUUID();
      const result = await readiness.client.quote({ owner, side, amountAtomic, minOutAtomic }, auth, quoteKey.current);
      if (currentOwner.current !== owner) return;
      quoteKey.current = null;
      setProof(result);
    } catch (cause) {
      if (currentOwner.current !== owner) return;
      if (cause instanceof QuoteRequestError && ["BROKERAGE_DISABLED", "BROKERAGE_NOT_CONFIGURED"].includes(cause.code)) {
        setReadiness({ kind: "disabled" });
      } else {
        setError(cause instanceof Error && cause.name === "Error" ? cause.message : "The quote is unavailable. Try again.");
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <aside className={`${styles.surface} ${styles.panel}`} aria-labelledby="trade-panel">
      <p className={styles.eyebrow}>Manual trade · Solana</p>
      <h2 id="trade-panel">Trade SOL</h2>
      <div className={styles.switch} role="group" aria-label="Trade side">
        {(["BUY", "SELL"] as const).map((value) => (
          <button key={value} className={side === value ? styles.primary : styles.secondary}
            type="button" disabled={busy} aria-pressed={side === value} onClick={() => selectSide(value)}>
            {value === "BUY" ? "Buy" : "Sell"}
          </button>
        ))}
      </div>
      <form onSubmit={(event) => void review(event)}>
        <label className={styles.field}>
          {side === "BUY" ? "USDC to spend" : "SOL to sell"}
          <span className={styles.amountField}>
            <input inputMode="decimal" placeholder="0.00" value={amount} maxLength={32} disabled={busy}
              onChange={(event) => { setAmount(event.target.value); clearQuote(); }} />
            <span aria-hidden="true">{pair.input.symbol}</span>
          </span>
        </label>
        <label className={styles.field}>
          Minimum {pair.output.symbol} to receive
          <span className={styles.amountField}>
            <input inputMode="decimal" placeholder="0.00" value={minimum} maxLength={32} disabled={busy}
              onChange={(event) => { setMinimum(event.target.value); clearQuote(); }} />
            <span aria-hidden="true">{pair.output.symbol}</span>
          </span>
        </label>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {readiness.kind === "loading" && <p className={styles.muted} role="status">Checking trading availability…</p>}
        {readiness.kind === "disabled" && (
          <>
            <p className={styles.muted} role="status">Trading is unavailable. You can still check SOL prices.</p>
            <button type="button" className={styles.secondary} onClick={() => setAttempt((n) => n + 1)}>Check availability</button>
          </>
        )}
        {readiness.kind === "error" && (
          <>
            <p className={styles.muted} role="status">Trading availability could not be checked.</p>
            <button type="button" className={styles.secondary} onClick={() => setAttempt((n) => n + 1)}>Try again</button>
          </>
        )}
        {readiness.kind === "ready" && (owner ? (
          <button type="submit" className={styles.primary} disabled={busy || !amount || !minimum}>
            {busy ? "Getting quote…" : side === "BUY" ? "Review buy" : "Review sell"}
          </button>
        ) : walletAction ?? <p className={styles.muted}>Wallet sign-in is unavailable.</p>)}
      </form>
      <dialog ref={dialog} className={styles.dialog} aria-label="Review trade quote">
        {proof && (
          <>
            <p className={styles.eyebrow}>Review {proof.side === "BUY" ? "buy" : "sell"}</p>
            <h2>{proof.side === "BUY" ? "Buy SOL" : "Sell SOL"}</h2>
            <QuoteDetails proof={proof} />
            {proof.reasons.length > 0 && <ul className={styles.error}>{proof.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>}
            <p className={styles.muted} role="status">
              {expired ? "Quote expired. Request a new quote." : "Signing is unavailable for this quote."}
            </p>
            <button type="button" className={styles.secondary} onClick={() => dialog.current?.close()}>Close</button>
          </>
        )}
      </dialog>
    </aside>
  );
}

export function QuoteDetails({ proof }: { proof: QuoteProof }) {
  const { input, output } = tradePair(proof.side);
  const display = (value: string, token: typeof input) => `${formatUnits(BigInt(value), token.decimals)} ${token.symbol}`;
  const quote = proof.quote;
  const feeAsset = quote?.feeMint ? assetByMint(quote.feeMint) : null;
  return (
    <dl className={styles.review}>
      <div><dt>You send</dt><dd>{display(proof.amountAtomic, input)}</dd></div>
      <div><dt>Estimated receive</dt><dd>{quote ? display(quote.outAmountAtomic, output) : "Unavailable"}</dd></div>
      <div><dt>Your minimum</dt><dd>{display(proof.userMinOutAtomic, output)}</dd></div>
      <div><dt>Quote minimum</dt><dd>{quote ? display(quote.otherAmountThresholdAtomic, output) : "Unavailable"}</dd></div>
      <div><dt>Provider fee</dt><dd>{quote?.feeBps == null ? "Unavailable" : `${quote.feeBps / 100}%${feeAsset ? ` · ${feeAsset.symbol}` : ""}`}</dd></div>
      <div><dt>Network</dt><dd>Solana mainnet</dd></div>
      <div><dt>Network fee</dt><dd>Unavailable</dd></div>
      {quote?.router && <div><dt>Route</dt><dd>{quote.router}</dd></div>}
      <div><dt>Quote ID</dt><dd>{proof.id}</dd></div>
      <div><dt>Expires</dt><dd>{new Date(quoteExpiry(proof)).toLocaleString()}</dd></div>
    </dl>
  );
}
