import { address, createSolanaRpc, mainnet } from "@solana/kit";
import { assertCanonicalBrokeragePair } from "./pairs";

/**
 * Finalized-only Solana reconciliation for the verified SOL/USDC pair.
 *
 * Absence, non-finalized status, provider timeout or malformed evidence never
 * proves failure: callers keep the submission PENDING and retry read-only with
 * the SAME signature. Only a finalized transaction can become a receipt.
 * Stage 1 does not enable submission; this module is used by unit tests and
 * the fail-closed execution path.
 */

const MAX_U64 = 18_446_744_073_709_551_615n;
const SIGNATURE_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{80,88}$/;
const SPL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const MAX_TOKEN_ACCOUNTS = 128;

export class ReconciliationError extends Error {
  constructor(options?: ErrorOptions) {
    super("Solana evidence could not verify this brokerage transaction; keep it pending.", options);
    this.name = "ReconciliationError";
  }
}

export type ReconciliationRpc = {
  getSignatureStatuses(signatures: unknown, config: { searchTransactionHistory: true }): {
    send(options?: { abortSignal?: AbortSignal }): Promise<unknown>;
  };
  getTransaction(signature: unknown, config: {
    commitment: "finalized";
    encoding: "json";
    maxSupportedTransactionVersion: 0;
  }): { send(options?: { abortSignal?: AbortSignal }): Promise<unknown> };
};

export type ReconciliationInput = {
  signature: string;
  walletAddress: string;
  inputMint: string;
  outputMint: string;
  inputDecimals: number;
  outputDecimals: number;
  expectedInputAmountRaw: string;
  requiredMinimumOutputRaw: string;
  /** Separate signed cap for the network fee only. */
  maximumNetworkFeeLamports: string;
  /** Separate signed cap for net wallet-native debit; no default. */
  maximumWalletNativeDebitLamportsRaw: string;
};

export type ReconciliationResult =
  | { status: "PENDING" }
  | { status: "FAILED"; slot: number; networkFeeLamports: string }
  | {
      status: "CONFIRMED";
      slot: number;
      actualInputAmountRaw: string;
      actualOutputAmountRaw: string;
      networkFeeLamports: string;
      actualWalletNativeDebitLamportsRaw: string;
    };

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function invalid(): never {
  throw new ReconciliationError();
}

function parsedAddress(value: unknown): string {
  if (typeof value !== "string") return invalid();
  try {
    return address(value).toString();
  } catch {
    return invalid();
  }
}

function rawAmount(value: unknown): bigint {
  if (typeof value !== "string" || value.length > 20 || !/^(?:0|[1-9]\d*)$/.test(value)) return invalid();
  const parsed = BigInt(value);
  if (parsed > MAX_U64) return invalid();
  return parsed;
}

function lamports(value: unknown): bigint {
  if (typeof value === "bigint" && value >= 0n && value <= MAX_U64) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  return invalid();
}

function safeSlot(value: unknown): number {
  if (typeof value === "bigint") {
    if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) return invalid();
    return Number(value);
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return invalid();
  return value;
}

type Validated = ReconciliationInput & {
  expectedInputRaw: bigint;
  minimumOutputRaw: bigint;
  maximumNetworkFee: bigint;
  maximumNativeDebit: bigint;
  inputIsSol: boolean;
  solMint: string;
  solDecimals: number;
};

function validate(input: ReconciliationInput): Validated {
  if (typeof input.signature !== "string" || !SIGNATURE_PATTERN.test(input.signature)) return invalid();
  const pair = (() => {
    try {
      return assertCanonicalBrokeragePair(input.inputMint, input.outputMint);
    } catch {
      return invalid();
    }
  })();
  if (
    input.inputMint !== pair.input.mint ||
    input.outputMint !== pair.output.mint ||
    input.inputDecimals !== pair.input.decimals ||
    input.outputDecimals !== pair.output.decimals
  ) {
    return invalid();
  }
  const walletAddress = parsedAddress(input.walletAddress);
  const expectedInputRaw = rawAmount(input.expectedInputAmountRaw);
  const minimumOutputRaw = rawAmount(input.requiredMinimumOutputRaw);
  const maximumNetworkFee = rawAmount(input.maximumNetworkFeeLamports);
  const maximumNativeDebit = rawAmount(input.maximumWalletNativeDebitLamportsRaw);
  if (
    expectedInputRaw <= 0n ||
    minimumOutputRaw <= 0n ||
    maximumNetworkFee <= 0n ||
    maximumNativeDebit < maximumNetworkFee
  ) {
    return invalid();
  }
  return {
    ...input,
    walletAddress,
    inputMint: parsedAddress(input.inputMint),
    outputMint: parsedAddress(input.outputMint),
    expectedInputRaw,
    minimumOutputRaw,
    maximumNetworkFee,
    maximumNativeDebit,
    inputIsSol: pair.input.symbol === "SOL",
    solMint: pair.input.symbol === "SOL" ? pair.input.mint : pair.output.mint,
    solDecimals: pair.input.symbol === "SOL" ? pair.input.decimals : pair.output.decimals,
  };
}

function statusFromResponse(response: unknown): { slot: number; failed: boolean } | null {
  const result = object(response);
  if (!result || !Array.isArray(result.value) || result.value.length !== 1) return invalid();
  const status = result.value[0];
  if (status === null) return null;
  const row = object(status);
  if (!row || !Object.prototype.hasOwnProperty.call(row, "err")) return invalid();
  // Only finalized evidence may advance the ledger.
  if (row.confirmationStatus !== "finalized") return null;
  return { slot: safeSlot(row.slot), failed: row.err !== null };
}

type BalanceEntry = {
  accountIndex: number;
  mint: string;
  owner: string;
  programId: string;
  amount: bigint;
  decimals: number;
};

function balanceEntries(value: unknown, accountKeysLength: number): Map<number, BalanceEntry> {
  if (!Array.isArray(value) || value.length > MAX_TOKEN_ACCOUNTS) return invalid();
  const result = new Map<number, BalanceEntry>();
  for (const raw of value) {
    const entry = object(raw);
    const ui = object(entry?.uiTokenAmount);
    if (
      !entry ||
      !ui ||
      !Number.isInteger(entry.accountIndex) ||
      (entry.accountIndex as number) < 0 ||
      (entry.accountIndex as number) >= accountKeysLength ||
      !Number.isInteger(ui.decimals) ||
      (ui.decimals as number) < 0 ||
      (ui.decimals as number) > 255
    ) {
      return invalid();
    }
    const accountIndex = entry.accountIndex as number;
    if (result.has(accountIndex)) return invalid();
    const programId = parsedAddress(entry.programId);
    if (programId !== SPL_TOKEN_PROGRAM) return invalid();
    result.set(accountIndex, {
      accountIndex,
      mint: parsedAddress(entry.mint),
      owner: parsedAddress(entry.owner),
      programId,
      amount: rawAmount(ui.amount),
      decimals: ui.decimals as number,
    });
  }
  return result;
}

function readReceipt(
  response: unknown,
  input: Validated,
  status: { slot: number; failed: boolean },
): ReconciliationResult {
  const result = object(response);
  const transaction = object(result?.transaction);
  const message = object(transaction?.message);
  const header = object(message?.header);
  const meta = object(result?.meta);
  if (
    !result ||
    !transaction ||
    !message ||
    !header ||
    !meta ||
    result.version !== 0 ||
    !Array.isArray(transaction.signatures) ||
    transaction.signatures.length !== 1 ||
    transaction.signatures[0] !== input.signature ||
    !Array.isArray(message.accountKeys) ||
    !Array.isArray(meta.preTokenBalances) ||
    !Array.isArray(meta.postTokenBalances) ||
    !Array.isArray(meta.preBalances) ||
    !Array.isArray(meta.postBalances) ||
    safeSlot(result.slot) !== status.slot
  ) {
    return invalid();
  }
  const keys = message.accountKeys.map(parsedAddress);
  const signers = header.numRequiredSignatures;
  if (signers !== 1 || keys[0] !== input.walletAddress) return invalid();
  const loaded = object(meta.loadedAddresses);
  if (!loaded || !Array.isArray(loaded.writable) || !Array.isArray(loaded.readonly)) return invalid();
  const accountKeys = [
    ...keys,
    ...loaded.writable.map(parsedAddress),
    ...loaded.readonly.map(parsedAddress),
  ];
  if (meta.preBalances.length !== accountKeys.length || meta.postBalances.length !== accountKeys.length) {
    return invalid();
  }
  const beforeLamports = meta.preBalances.map(lamports);
  const afterLamports = meta.postBalances.map(lamports);
  const fee = lamports(meta.fee);
  if (fee <= 0n || fee > input.maximumNetworkFee) return invalid();
  const nativeDebit = beforeLamports[0] - afterLamports[0];
  // Bound net native wallet debit. Fee and total native debit are separate
  // signed caps; a native SOL payout makes nativeDebit negative on success.
  if (nativeDebit > input.maximumNativeDebit) return invalid();
  if (!Object.prototype.hasOwnProperty.call(meta, "err") || (meta.err !== null) !== status.failed) {
    return invalid();
  }
  if (status.failed) {
    // Failed transactions roll back state and only charge the fee payer fee.
    // Any other native movement is unproven evidence, not a receipt.
    if (nativeDebit !== fee) return invalid();
    return { status: "FAILED", slot: status.slot, networkFeeLamports: fee.toString() };
  }

  const pre = balanceEntries(meta.preTokenBalances, accountKeys.length);
  const post = balanceEntries(meta.postTokenBalances, accountKeys.length);
  let inputDelta = 0n;
  let grossInputDebit = 0n;
  let outputDelta = 0n;
  let hasInput = false;
  let hasOutput = false;
  let walletSolDelta = 0n;
  let counterpartySolDelta = 0n;
  let createdWalletTokenRent = 0n;
  let closedWalletTokenLamports = 0n;
  // WSOL token accounts hold native lamports: reserve = lamports - amount.
  // Other SPL token accounts hold only rent/reserve lamports.
  const reserve = (token: BalanceEntry | undefined, accountLamports: bigint): bigint => {
    if (!token) return 0n;
    if (token.mint !== input.solMint) return accountLamports;
    if (accountLamports < token.amount) return invalid();
    return accountLamports - token.amount;
  };
  for (const index of new Set([...pre.keys(), ...post.keys()])) {
    const before = pre.get(index);
    const after = post.get(index);
    if (
      (!before && after && beforeLamports[index] !== 0n) ||
      (before && !after && afterLamports[index] !== 0n)
    ) {
      return invalid();
    }
    if (
      before &&
      after &&
      (before.mint !== after.mint ||
        before.owner !== after.owner ||
        before.programId !== after.programId ||
        before.decimals !== after.decimals)
    ) {
      return invalid();
    }
    const entry = before ?? after;
    if (!entry) continue;
    if (entry.mint === input.solMint && entry.decimals !== input.solDecimals) return invalid();
    if (entry.mint === input.inputMint && entry.decimals !== input.inputDecimals) return invalid();
    if (entry.mint === input.outputMint && entry.decimals !== input.outputDecimals) return invalid();
    const beforeReserve = reserve(before, beforeLamports[index]);
    const afterReserve = reserve(after, afterLamports[index]);
    const delta = (after?.amount ?? 0n) - (before?.amount ?? 0n);
    if (entry.owner !== input.walletAddress) {
      if (entry.mint === input.solMint) counterpartySolDelta += delta;
      continue;
    }
    // Wallet token-account reserve changes are native SOL movement separate
    // from the trade principal, which is accounted through WSOL token deltas.
    if (!before && after) createdWalletTokenRent += afterReserve;
    if (before && !after) closedWalletTokenLamports += beforeReserve;
    if (before && after && beforeReserve !== afterReserve) return invalid();
    if (entry.mint === input.inputMint) {
      hasInput = true;
      inputDelta += delta;
      if (delta < 0n) grossInputDebit -= delta;
      if (entry.mint === input.solMint) walletSolDelta += delta;
    } else if (entry.mint === input.outputMint) {
      if (delta < 0n) return invalid();
      hasOutput = true;
      outputDelta += delta;
      if (entry.mint === input.solMint) walletSolDelta += delta;
    } else if (delta !== 0n) {
      // Any wallet-owned third-token movement is outside this exact trade.
      return invalid();
    }
  }
  // Native SOL trade flow, net of network fee and only proven wallet token
  // rent/cleanup, must equal the WSOL token flow at the exact fee payer.
  const nativeTradeSignedDebit =
    nativeDebit - fee - createdWalletTokenRent + closedWalletTokenLamports;
  if (nativeTradeSignedDebit !== counterpartySolDelta + walletSolDelta) {
    return invalid();
  }
  if (input.inputIsSol) {
    // SELL SOL -> USDC: native lamports, WSOL token balance, or both.
    if (walletSolDelta > 0n || nativeTradeSignedDebit < 0n) return invalid();
    const actualInput = -walletSolDelta + nativeTradeSignedDebit;
    if (
      !hasOutput ||
      actualInput <= 0n ||
      grossInputDebit > input.expectedInputRaw ||
      actualInput > input.expectedInputRaw ||
      outputDelta < input.minimumOutputRaw ||
      outputDelta > MAX_U64 ||
      actualInput > MAX_U64
    ) {
      return invalid();
    }
    return {
      status: "CONFIRMED",
      slot: status.slot,
      actualInputAmountRaw: actualInput.toString(),
      actualOutputAmountRaw: outputDelta.toString(),
      networkFeeLamports: fee.toString(),
      actualWalletNativeDebitLamportsRaw: nativeDebit.toString(),
    };
  }
  // BUY USDC -> SOL: native lamports payout, WSOL token balance, or both.
  if (walletSolDelta < 0n || nativeTradeSignedDebit > 0n) return invalid();
  const actualInput = -inputDelta;
  const actualOutput = walletSolDelta - nativeTradeSignedDebit;
  if (
    !hasInput ||
    actualInput <= 0n ||
    grossInputDebit > input.expectedInputRaw ||
    actualInput > input.expectedInputRaw ||
    actualOutput <= 0n ||
    actualOutput < input.minimumOutputRaw ||
    actualOutput > MAX_U64
  ) {
    return invalid();
  }
  return {
    status: "CONFIRMED",
    slot: status.slot,
    actualInputAmountRaw: actualInput.toString(),
    actualOutputAmountRaw: actualOutput.toString(),
    networkFeeLamports: fee.toString(),
    actualWalletNativeDebitLamportsRaw: nativeDebit.toString(),
  };
}

export async function reconcileBrokerageOnChain(
  input: ReconciliationInput,
  rpc?: ReconciliationRpc,
): Promise<ReconciliationResult> {
  const validated = validate(input);
  let client = rpc;
  if (!client) {
    const url = (process.env.PATOK_BROKERAGE_SOLANA_RPC_URL || process.env.SOLANA_RPC_URL ||
      "https://api.mainnet-beta.solana.com").trim();
    client = createSolanaRpc(mainnet(url)) as unknown as ReconciliationRpc;
  }
  try {
    const statusResponse = await client
      .getSignatureStatuses([validated.signature], { searchTransactionHistory: true })
      .send({ abortSignal: AbortSignal.timeout(10_000) });
    const status = statusFromResponse(statusResponse);
    if (!status) return { status: "PENDING" };
    const transactionResponse = await client
      .getTransaction(validated.signature, {
        commitment: "finalized",
        encoding: "json",
        maxSupportedTransactionVersion: 0,
      })
      .send({ abortSignal: AbortSignal.timeout(10_000) });
    if (transactionResponse === null) return { status: "PENDING" };
    return readReceipt(transactionResponse, validated, status);
  } catch (cause) {
    if (cause instanceof ReconciliationError) throw cause;
    throw new ReconciliationError({ cause });
  }
}
