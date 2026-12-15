import {
  address,
  getAddressEncoder,
  getCompiledTransactionMessageDecoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  isAddress,
  type Address,
} from "@solana/kit";
import { sha256Base64Url } from "./http";

export const MAX_BROKERAGE_TRANSACTION_BYTES = 2_048;
const MAX_INSTRUCTIONS = 32;
const MAX_LOOKUP_TABLES = 4;
const MAX_ACCOUNTS = 64;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export type TransactionValidationCode =
  | "INVALID_TRANSACTION"
  | "MESSAGE_MISMATCH"
  | "SIGNER_MISMATCH"
  | "UNRESOLVED_LOOKUP_TABLE"
  | "UNAUTHORIZED_ACCOUNT"
  | "UNAUTHORIZED_PROGRAM"
  | "TRANSACTION_SEMANTICS_UNVERIFIED"
  | "ECONOMIC_LIMIT_EXCEEDED";

export class TransactionValidationError extends Error {
  constructor(readonly code: TransactionValidationCode) {
    super(code);
    this.name = "TransactionValidationError";
  }
}

function fail(code: TransactionValidationCode): never {
  throw new TransactionValidationError(code);
}

export function canonicalTransactionBytes(serialized: string): Uint8Array {
  if (typeof serialized !== "string" || serialized.length === 0 || !BASE64_RE.test(serialized)) {
    fail("INVALID_TRANSACTION");
  }
  const bytes = new Uint8Array(Buffer.from(serialized, "base64"));
  if (
    bytes.length === 0 ||
    bytes.length > MAX_BROKERAGE_TRANSACTION_BYTES ||
    Buffer.from(bytes).toString("base64") !== serialized
  ) {
    fail("INVALID_TRANSACTION");
  }
  return bytes;
}

function decodeVersion0(serialized: string) {
  try {
    const transaction = getTransactionDecoder().decode(canonicalTransactionBytes(serialized));
    const compiled = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
    if (compiled.version !== 0) fail("INVALID_TRANSACTION");
    return { transaction, compiled };
  } catch (err) {
    if (err instanceof TransactionValidationError) throw err;
    fail("INVALID_TRANSACTION");
  }
}

export type UnsignedEnvelopeInspection = {
  feePayer: string;
  messageFingerprint: string;
  instructionCount: number;
  lookupTableCount: number;
  signerCount: number;
  /** Program ids visible in the static account table; ALT-loaded programs stay unresolved. */
  staticProgramAddresses: string[];
  unresolvedLookupTables: boolean;
};

/**
 * Envelope-only guard for an unsigned Jupiter order transaction:
 * version 0, exactly one signer, fee payer = authenticated wallet, signature
 * slot present and null, bounded instructions/accounts/lookup tables.
 * Envelope success is NEVER approval of transaction effects.
 */
export function inspectUnsignedOrderEnvelope(
  serialized: string,
  walletAddress: string,
): UnsignedEnvelopeInspection {
  if (!isAddress(walletAddress)) fail("SIGNER_MISMATCH");
  const wallet = address(walletAddress);
  const { transaction, compiled } = decodeVersion0(serialized);
  const signatureKeys = Object.keys(transaction.signatures);
  if (
    compiled.header.numSignerAccounts !== 1 ||
    compiled.header.numReadonlySignerAccounts !== 0 ||
    compiled.staticAccounts[0] !== wallet ||
    compiled.header.numReadonlyNonSignerAccounts > compiled.staticAccounts.length - 1 ||
    signatureKeys.length !== 1 ||
    signatureKeys[0] !== wallet ||
    transaction.signatures[wallet] !== null ||
    compiled.instructions.length === 0 ||
    compiled.instructions.length > MAX_INSTRUCTIONS ||
    compiled.staticAccounts.length > MAX_ACCOUNTS ||
    (compiled.addressTableLookups?.length ?? 0) > MAX_LOOKUP_TABLES
  ) {
    fail("INVALID_TRANSACTION");
  }
  const staticSet = new Set<string>(compiled.staticAccounts.map(String));
  const programs = new Set<string>();
  for (const instruction of compiled.instructions) {
    const program = compiled.staticAccounts[instruction.programAddressIndex];
    if (program) programs.add(String(program));
  }
  void staticSet;
  return {
    feePayer: String(compiled.staticAccounts[0]),
    messageFingerprint: sha256Base64Url(Uint8Array.from(transaction.messageBytes)),
    instructionCount: compiled.instructions.length,
    lookupTableCount: compiled.addressTableLookups?.length ?? 0,
    signerCount: compiled.header.numSignerAccounts,
    staticProgramAddresses: [...programs],
    unresolvedLookupTables: (compiled.addressTableLookups?.length ?? 0) > 0,
  };
}

export function fingerprintTransactionMessage(serialized: string): string {
  const { transaction } = decodeVersion0(serialized);
  return sha256Base64Url(Uint8Array.from(transaction.messageBytes));
}

/**
 * Verifies a signed wire transaction against the exact frozen message bytes:
 * same message fingerprint, same single fee-payer/signer wallet, and a valid
 * Ed25519 signature over those bytes.
 */
export async function verifySignedTransaction(input: {
  signedTransaction: string;
  walletAddress: string;
  expectedMessageFingerprint: string;
}): Promise<{ signature: string; messageFingerprint: string }> {
  if (!isAddress(input.walletAddress)) fail("SIGNER_MISMATCH");
  const wallet = address(input.walletAddress);
  const { transaction, compiled } = decodeVersion0(input.signedTransaction);
  const fingerprint = sha256Base64Url(Uint8Array.from(transaction.messageBytes));
  if (fingerprint !== input.expectedMessageFingerprint) fail("MESSAGE_MISMATCH");
  if (
    compiled.version !== 0 ||
    compiled.header.numSignerAccounts !== 1 ||
    compiled.header.numReadonlySignerAccounts !== 0 ||
    compiled.staticAccounts[0] !== wallet
  ) {
    fail("SIGNER_MISMATCH");
  }
  const keys = Object.keys(transaction.signatures);
  const signature = transaction.signatures[wallet];
  if (keys.length !== 1 || keys[0] !== wallet || !signature || signature.length !== 64) {
    fail("SIGNER_MISMATCH");
  }
  let valid = false;
  try {
    const key = await globalThis.crypto.subtle.importKey(
      "raw",
      Uint8Array.from(getAddressEncoder().encode(wallet)),
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    valid = await globalThis.crypto.subtle.verify(
      "Ed25519",
      key,
      Uint8Array.from(signature),
      Uint8Array.from(transaction.messageBytes),
    );
  } catch {
    valid = false;
  }
  if (!valid) fail("SIGNER_MISMATCH");
  let base58Signature: string;
  try {
    base58Signature = getSignatureFromTransaction(transaction);
  } catch {
    fail("INVALID_TRANSACTION");
  }
  return { signature: base58Signature, messageFingerprint: fingerprint };
}

export type ResolvedInstruction = Readonly<{
  programAddress: string;
  accounts: readonly Readonly<{ address: string; writable: boolean; signer: boolean }>[];
  data: Uint8Array;
}>;

export type PreparedTransactionInspection = Readonly<{
  feePayer: string;
  allAddresses: readonly string[];
  writableAddresses: readonly string[];
  lookupTableAddresses: readonly string[];
  instructions: readonly ResolvedInstruction[];
  effects?: Readonly<{
    maximumInputRaw: string;
    requiredMinimumOutputRaw: string;
    maximumWalletNativeDebitLamportsRaw: string;
  }>;
}>;

export type InstructionEffectProof = Readonly<{
  requestId: string;
  inputMint: string;
  outputMint: string;
  maximumInputRaw: string;
  guaranteedMinimumOutputRaw: string;
  maximumNetworkFeeLamports: string;
  tokenFees: readonly Readonly<{ mint: string; raw: string }>[];
  otherTokenDebits: readonly Readonly<{ mint: string; raw: string }>[];
  otherNativeDebitLamports: string;
  coveredInstructionIndexes: readonly number[];
}>;

export type PreparedTransactionPolicy = Readonly<{
  allowedProgramIds: readonly string[];
  allowedWritableAddresses: readonly string[];
  minimumOutputRaw: string;
  maximumNetworkFeeLamports: string;
  maximumAdditionalNativeDebitLamports?: string;
  maximumTokenFeesRaw: Readonly<Record<string, string>>;
  verifyInstructionEffects?: (inspection: PreparedTransactionInspection) => Promise<InstructionEffectProof>;
}>;

/**
 * Deliberately impossible-to-satisfy policy. Jupiter Swap v2 routes (Metis,
 * RFQ, multi-hop, lookup-table-loaded programs) have no reviewed
 * instruction-level effect decoder in this stage, so no transaction may be
 * approved for signing. Mirrors StockPilot's fail-closed placeholder.
 */
export const BROKERAGE_FAIL_CLOSED_POLICY: PreparedTransactionPolicy = Object.freeze({
  allowedProgramIds: Object.freeze([]),
  allowedWritableAddresses: Object.freeze([]),
  minimumOutputRaw: "1",
  maximumNetworkFeeLamports: "0",
  maximumTokenFeesRaw: Object.freeze({}),
});

/**
 * Fail-closed policy gate. There is no permissive default: a policy without a
 * route-specific instruction-effect verifier can never approve an order.
 */
export async function assertBrokerageTransactionPolicy(
  _prepared: { transaction: string; walletAddress: string; inputMint: string; outputMint: string },
  policy: PreparedTransactionPolicy = BROKERAGE_FAIL_CLOSED_POLICY,
): Promise<never> {
  if (
    !policy ||
    policy.allowedProgramIds.length === 0 ||
    typeof policy.verifyInstructionEffects !== "function"
  ) {
    fail("TRANSACTION_SEMANTICS_UNVERIFIED");
  }
  // No verified effect proof verifier is installed for Jupiter Swap v2 routes.
  fail("TRANSACTION_SEMANTICS_UNVERIFIED");
}

export function assertSignedSignerWallet(walletAddress: string): Address {
  if (!isAddress(walletAddress)) fail("SIGNER_MISMATCH");
  return address(walletAddress);
}
