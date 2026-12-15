import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac, generateKeyPairSync, sign as edSign } from "node:crypto";
import {
  address,
  appendTransactionMessageInstruction,
  blockhash,
  compileTransaction,
  createTransactionMessage,
  getAddressFromPublicKey,
  getSignatureFromTransaction,
  getTransactionDecoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
} from "@solana/kit";
import { ASSETS } from "../lib/domain/assets";
import {
  assertAuthorizationWallet,
  assertOrderStillValid,
  createSigningAuthorization,
  isSigningAuthorization,
  readSigningAuthorization,
  type SigningAuthorization,
} from "../lib/server/brokerage/authorization";
import { BrokerageError } from "../lib/server/brokerage/errors";
import {
  BrokerageNotSubmittedError,
  executeBrokerageOnce,
  type ExecutionDependencies,
  type ProviderExecutionResult,
} from "../lib/server/brokerage/execution";
import {
  ExecutionLedgerError,
  MemoryExecutionLedger,
} from "../lib/server/brokerage/ledger";
import {
  reconcileBrokerageOnChain,
  ReconciliationError,
  type ReconciliationInput,
  type ReconciliationRpc,
  type ReconciliationResult,
} from "../lib/server/brokerage/reconciliation";
import {
  assertBrokerageTransactionPolicy,
  BROKERAGE_FAIL_CLOSED_POLICY,
  fingerprintTransactionMessage,
  inspectUnsignedOrderEnvelope,
  TransactionValidationError,
  verifySignedTransaction,
  type PreparedTransactionPolicy,
} from "../lib/server/brokerage/transaction-validation";

const JUPITER_V6_PROGRAM = address("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
const TEST_BLOCKHASH = blockhash("11111111111111111111111111111111");
const SPL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const SOL_MINT = ASSETS.SOL.mint;
const USDC_MINT = ASSETS.USDC.mint;
const SIGNING_SECRET = "patok-test-signing-secret-not-for-production";
const NOW = 1_760_000_000_000;

type TestSigner = {
  address: Address;
  sign(bytes: Uint8Array): Uint8Array;
};

async function createTestSigner(): Promise<TestSigner> {
  // Ephemeral local fixture key only; no user key or real secret is read.
  const pair = generateKeyPairSync("ed25519");
  const publicDer = pair.publicKey.export({ format: "der", type: "spki" });
  const publicRaw = new Uint8Array(publicDer.subarray(publicDer.length - 32));
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    "raw",
    publicRaw,
    { name: "Ed25519" },
    true,
    ["verify"],
  );
  return {
    address: await getAddressFromPublicKey(cryptoKey),
    sign: (bytes) => new Uint8Array(edSign(null, Buffer.from(bytes), pair.privateKey)),
  };
}

function buildMessageBytes(feePayer: Address, data = new Uint8Array([1, 2, 3])): Uint8Array {
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (draft) => setTransactionMessageFeePayer(feePayer, draft),
    (draft) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: TEST_BLOCKHASH, lastValidBlockHeight: 150n },
        draft,
      ),
    (draft) =>
      appendTransactionMessageInstruction(
        { programAddress: JUPITER_V6_PROGRAM, accounts: [], data },
        draft,
      ),
  );
  return Uint8Array.from(compileTransaction(message).messageBytes);
}

function unsignedTransactionBase64(messageBytes: Uint8Array): string {
  return Buffer.concat([Buffer.from([1]), Buffer.alloc(64), Buffer.from(messageBytes)]).toString("base64");
}

function signedTransactionBase64(messageBytes: Uint8Array, signer: TestSigner): string {
  const signature = signer.sign(messageBytes);
  return Buffer.concat([
    Buffer.from([1]),
    Buffer.from(signature),
    Buffer.from(messageBytes),
  ]).toString("base64");
}

function signatureFromSignedTransaction(serialized: string): string {
  const decoded = getTransactionDecoder().decode(new Uint8Array(Buffer.from(serialized, "base64")));
  return getSignatureFromTransaction(decoded);
}

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected promise to reject.");
}

function captureSyncError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("Expected function to throw.");
}

function expectTransactionError(error: unknown, code: string): void {
  expect(error).toBeInstanceOf(TransactionValidationError);
  expect((error as TransactionValidationError).code).toBe(code);
}

function expectBrokerageError(error: unknown, code: string, status?: number): void {
  expect(error).toBeInstanceOf(BrokerageError);
  expect((error as BrokerageError).code).toBe(code);
  if (status !== undefined) expect((error as BrokerageError).status).toBe(status);
}

let wallet: TestSigner;
let attacker: TestSigner;
let messageBytes: Uint8Array;

beforeEach(async () => {
  wallet = await createTestSigner();
  attacker = await createTestSigner();
  messageBytes = buildMessageBytes(wallet.address);
});

describe("brokerage transaction validation", () => {
  it("pins the unsigned order envelope and exact message fingerprint", () => {
    const serialized = unsignedTransactionBase64(messageBytes);
    const inspection = inspectUnsignedOrderEnvelope(serialized, wallet.address);
    expect(inspection).toMatchObject({
      feePayer: wallet.address,
      instructionCount: 1,
      lookupTableCount: 0,
      signerCount: 1,
      staticProgramAddresses: [JUPITER_V6_PROGRAM],
      unresolvedLookupTables: false,
    });
    expect(inspection.messageFingerprint).toBe(fingerprintTransactionMessage(serialized));
    expect(inspection.messageFingerprint).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("accepts a signed transaction only when bytes and single wallet signer match", async () => {
    const serialized = signedTransactionBase64(messageBytes, wallet);
    const expectedMessageFingerprint = fingerprintTransactionMessage(serialized);
    const verified = await verifySignedTransaction({
      signedTransaction: serialized,
      walletAddress: wallet.address,
      expectedMessageFingerprint,
    });
    expect(verified.messageFingerprint).toBe(expectedMessageFingerprint);
    expect(verified.signature).toBe(signatureFromSignedTransaction(serialized));
  });

  it("rejects modified signed message bytes even with the original valid signature", async () => {
    const serialized = signedTransactionBase64(messageBytes, wallet);
    const expectedMessageFingerprint = fingerprintTransactionMessage(serialized);
    const decoded = Buffer.from(serialized, "base64");
    // Flip the last instruction-data byte: structure stays decodable v0, message bytes change.
    decoded[decoded.length - 2] ^= 0x01;
    const error = await captureError(
      verifySignedTransaction({
        signedTransaction: decoded.toString("base64"),
        walletAddress: wallet.address,
        expectedMessageFingerprint,
      }),
    );
    expectTransactionError(error, "MESSAGE_MISMATCH");
  });

  it("rejects a modified signature over the exact expected message", async () => {
    const serialized = signedTransactionBase64(messageBytes, wallet);
    const expectedMessageFingerprint = fingerprintTransactionMessage(serialized);
    const decoded = Buffer.from(serialized, "base64");
    decoded[1] ^= 0x01; // first signature byte
    const error = await captureError(
      verifySignedTransaction({
        signedTransaction: decoded.toString("base64"),
        walletAddress: wallet.address,
        expectedMessageFingerprint,
      }),
    );
    expectTransactionError(error, "SIGNER_MISMATCH");
  });

  it("rejects a transaction signed by a different key for the wallet slot", async () => {
    const serialized = signedTransactionBase64(messageBytes, attacker);
    const expectedMessageFingerprint = fingerprintTransactionMessage(serialized);
    const error = await captureError(
      verifySignedTransaction({
        signedTransaction: serialized,
        walletAddress: wallet.address,
        expectedMessageFingerprint,
      }),
    );
    expectTransactionError(error, "SIGNER_MISMATCH");
  });

  it("rejects a wrong fee payer even when the presented signer is the authenticated wallet", async () => {
    const wrongPayerMessage = buildMessageBytes(attacker.address);
    const serialized = signedTransactionBase64(wrongPayerMessage, attacker);
    const expectedMessageFingerprint = fingerprintTransactionMessage(serialized);
    const error = await captureError(
      verifySignedTransaction({
        signedTransaction: serialized,
        walletAddress: wallet.address,
        expectedMessageFingerprint,
      }),
    );
    expectTransactionError(error, "SIGNER_MISMATCH");

    const envelopeError = await captureError(
      Promise.resolve().then(() =>
        inspectUnsignedOrderEnvelope(unsignedTransactionBase64(wrongPayerMessage), wallet.address),
      ),
    );
    expectTransactionError(envelopeError, "INVALID_TRANSACTION");
  });

  it("stays fail-closed for the default and even a supplied route policy", async () => {
    const prepared = {
      transaction: signedTransactionBase64(messageBytes, wallet),
      walletAddress: wallet.address,
      inputMint: SOL_MINT,
      outputMint: USDC_MINT,
    };
    const defaultError = await captureError(
      assertBrokerageTransactionPolicy(prepared, BROKERAGE_FAIL_CLOSED_POLICY),
    );
    expectTransactionError(defaultError, "TRANSACTION_SEMANTICS_UNVERIFIED");

    const supplied: PreparedTransactionPolicy = {
      allowedProgramIds: [JUPITER_V6_PROGRAM],
      allowedWritableAddresses: [],
      minimumOutputRaw: "1",
      maximumNetworkFeeLamports: "100000",
      maximumTokenFeesRaw: {},
      verifyInstructionEffects: async () => ({
        requestId: "req-1",
        inputMint: SOL_MINT,
        outputMint: USDC_MINT,
        maximumInputRaw: "1",
        guaranteedMinimumOutputRaw: "1",
        maximumNetworkFeeLamports: "5000",
        tokenFees: [],
        otherTokenDebits: [],
        otherNativeDebitLamports: "0",
        coveredInstructionIndexes: [0],
      }),
    };
    const suppliedError = await captureError(assertBrokerageTransactionPolicy(prepared, supplied));
    expectTransactionError(suppliedError, "TRANSACTION_SEMANTICS_UNVERIFIED");
  });
});

type AuthorizationPayload = Omit<SigningAuthorization, "kind" | "version" | "createdAt" | "expiresAt">;

function authInput(overrides: Partial<AuthorizationPayload> = {}): AuthorizationPayload {
  return {
    quoteId: "quote-1",
    ownerUserId: "did:privy:testuser123",
    walletAddress: wallet.address,
    inputMint: SOL_MINT,
    outputMint: USDC_MINT,
    inputDecimals: 9,
    outputDecimals: 6,
    inputAmountRaw: "1000000000",
    userMinOutAtomic: "145000000",
    referenceOutAtomic: "146000000",
    effectiveFloorAtomic: "145000000",
    decodedMinimumOutputRaw: "145000000",
    feeBps: null,
    feeMint: null,
    providerRequestId: "req-1",
    messageFingerprint: fingerprintTransactionMessage(
      signedTransactionBase64(messageBytes, wallet),
    ),
    orderExpiresAt: new Date(NOW + 60_000).toISOString(),
    lastValidBlockHeight: "150",
    maximumNetworkFeeLamports: "100000",
    maximumWalletNativeDebitLamportsRaw: "2000000000",
    ...overrides,
  };
}

function issueAuthorization(overrides: Partial<AuthorizationPayload> = {}, now = NOW): SigningAuthorization {
  const token = createSigningAuthorization(authInput(overrides), SIGNING_SECRET, now);
  return readSigningAuthorization(token, SIGNING_SECRET, now);
}

describe("brokerage signing authorization and expiry", () => {
  it("round-trips a signed authorization bound to wallet, message fingerprint and block height", () => {
    const auth = issueAuthorization();
    expect(auth).toMatchObject({
      kind: "patok-brokerage-signing",
      version: 1,
      walletAddress: wallet.address,
      messageFingerprint: authInput().messageFingerprint,
      maximumNetworkFeeLamports: "100000",
      maximumWalletNativeDebitLamportsRaw: "2000000000",
    });
    expect(() => assertAuthorizationWallet(auth, wallet.address)).not.toThrow();
    expect(() => assertOrderStillValid(auth, 150n, NOW)).not.toThrow();
    expect(() => assertOrderStillValid(auth, 1n, NOW)).not.toThrow();
    try {
      assertAuthorizationWallet(auth, attacker.address);
      throw new Error("expected WALLET_MISMATCH");
    } catch (error) {
      if (error instanceof Error && error.message === "expected WALLET_MISMATCH") throw error;
      expectBrokerageError(error, "WALLET_MISMATCH", 403);
    }
  });

  it("rejects an authorization read at or after expiresAt and rejects already-expired orders", () => {
    const token = createSigningAuthorization(authInput(), SIGNING_SECRET, NOW);
    try {
      readSigningAuthorization(token, SIGNING_SECRET, NOW + 60_000);
      throw new Error("expected ORDER_EXPIRED");
    } catch (error) {
      if (error instanceof Error && error.message === "expected ORDER_EXPIRED") throw error;
      expectBrokerageError(error, "ORDER_EXPIRED", 409);
    }
    try {
      createSigningAuthorization(
        authInput({ orderExpiresAt: new Date(NOW - 1).toISOString() }),
        SIGNING_SECRET,
        NOW,
      );
      throw new Error("expected ORDER_EXPIRED");
    } catch (error) {
      if (error instanceof Error && error.message === "expected ORDER_EXPIRED") throw error;
      expectBrokerageError(error, "ORDER_EXPIRED", 409);
    }
  });

  it("rejects block-height expiry and unknown block height when lastValidBlockHeight is set", () => {
    const auth = issueAuthorization();
    for (const height of [151n, null]) {
      try {
        assertOrderStillValid(auth, height, NOW);
        throw new Error("expected ORDER_EXPIRED");
      } catch (error) {
        if (error instanceof Error && error.message === "expected ORDER_EXPIRED") throw error;
        expectBrokerageError(error, "ORDER_EXPIRED", 409);
      }
    }
  });

  it("caps authorization lifetime at the shorter of order expiry and maximum TTL", () => {
    const orderBound = issueAuthorization({
      orderExpiresAt: new Date(NOW + 60_000).toISOString(),
    });
    expect(orderBound.expiresAt).toBe(NOW + 60_000);

    const ttlBound = issueAuthorization({
      orderExpiresAt: new Date(NOW + 10 * 60_000).toISOString(),
    });
    expect(ttlBound.expiresAt).toBe(NOW + 5 * 60_000);

    for (const auth of [orderBound, ttlBound]) {
      expect(() => assertOrderStillValid(auth, 100n, auth.expiresAt - 1)).not.toThrow();
      expectBrokerageError(
        captureSyncError(() => assertOrderStillValid(auth, 100n, auth.expiresAt)),
        "ORDER_EXPIRED",
        409,
      );
    }
  });

  it("rejects non-canonical SOL/USDC pairs and mismatched decimals at authorization creation", () => {
    const invalidPairs = [
      { inputMint: ASSETS.JUP.mint, outputMint: USDC_MINT },
      { inputMint: SOL_MINT, outputMint: ASSETS.JUP.mint },
      { inputMint: SOL_MINT, outputMint: SOL_MINT },
      { inputMint: SOL_MINT, outputMint: USDC_MINT, inputDecimals: 6 },
      { inputMint: SOL_MINT, outputMint: USDC_MINT, outputDecimals: 9 },
    ];
    for (const overrides of invalidPairs) {
      expectBrokerageError(
        captureSyncError(() => createSigningAuthorization(authInput(overrides), SIGNING_SECRET, NOW)),
        "TRANSACTION_MISMATCH",
        409,
      );
    }

    const validShape = {
      ...authInput(),
      kind: "patok-brokerage-signing" as const,
      version: 1 as const,
      createdAt: NOW,
      expiresAt: NOW + 60_000,
    };
    expect(isSigningAuthorization(validShape)).toBe(true);
    expect(isSigningAuthorization({ ...validShape, inputMint: ASSETS.JUP.mint })).toBe(false);
    expect(isSigningAuthorization({ ...validShape, inputMint: USDC_MINT, outputMint: SOL_MINT })).toBe(false);
    expect(
      isSigningAuthorization({
        ...validShape,
        inputMint: USDC_MINT,
        outputMint: SOL_MINT,
        inputDecimals: 6,
        outputDecimals: 9,
      }),
    ).toBe(true);
    const { maximumNetworkFeeLamports: _missing, ...withoutNetworkFeeCap } = validShape;
    expect(isSigningAuthorization(withoutNetworkFeeCap)).toBe(false);
    expect(isSigningAuthorization({ ...validShape, inputDecimals: 6 })).toBe(false);

    // Fail closed for a signed legacy token that lacks the separate network-fee cap.
    const legacyPayload = Buffer.from(JSON.stringify(withoutNetworkFeeCap), "utf8").toString("base64url");
    const legacySignature = createHmac("sha256", SIGNING_SECRET)
      .update(legacyPayload, "utf8")
      .digest("base64url");
    expectBrokerageError(
      captureSyncError(() =>
        readSigningAuthorization(`${legacyPayload}.${legacySignature}`, SIGNING_SECRET, NOW),
      ),
      "TRANSACTION_MISMATCH",
      409,
    );
  });

  it("requires separate positive canonical fee caps with native debit cap covering network fee", () => {
    const invalidCaps = [
      { maximumNetworkFeeLamports: "0" },
      { maximumNetworkFeeLamports: "01" },
      { maximumNetworkFeeLamports: "-1" },
      { maximumNetworkFeeLamports: "1.5" },
      { maximumNetworkFeeLamports: "18446744073709551616" },
      { maximumNetworkFeeLamports: "2000000001" },
      { maximumWalletNativeDebitLamportsRaw: "0" },
      { maximumNetworkFeeLamports: "100000", maximumWalletNativeDebitLamportsRaw: "99999" },
      { maximumNetworkFeeLamports: undefined as unknown as string },
    ];
    for (const overrides of invalidCaps) {
      expectBrokerageError(
        captureSyncError(() => createSigningAuthorization(authInput(overrides), SIGNING_SECRET, NOW)),
        "TRANSACTION_MISMATCH",
        409,
      );
    }

    const distinct = issueAuthorization({
      maximumNetworkFeeLamports: "5000",
      maximumWalletNativeDebitLamportsRaw: "9000000",
    });
    expect(distinct.maximumNetworkFeeLamports).toBe("5000");
    expect(distinct.maximumWalletNativeDebitLamportsRaw).toBe("9000000");

    const equal = issueAuthorization({
      maximumNetworkFeeLamports: "5000",
      maximumWalletNativeDebitLamportsRaw: "5000",
    });
    expect(equal.maximumNetworkFeeLamports).toBe("5000");
    expect(equal.maximumWalletNativeDebitLamportsRaw).toBe("5000");
  });
});

function reconciliationInput(overrides: Partial<ReconciliationInput> = {}): ReconciliationInput {
  return {
    signature: "4".repeat(88),
    walletAddress: wallet.address,
    inputMint: SOL_MINT,
    outputMint: USDC_MINT,
    inputDecimals: 9,
    outputDecimals: 6,
    expectedInputAmountRaw: "1000000000",
    requiredMinimumOutputRaw: "145000000",
    maximumNetworkFeeLamports: "100000",
    maximumWalletNativeDebitLamportsRaw: "2000000000",
    ...overrides,
  };
}

function buyReconciliationInput(overrides: Partial<ReconciliationInput> = {}): ReconciliationInput {
  return {
    signature: "4".repeat(88),
    walletAddress: wallet.address,
    inputMint: USDC_MINT,
    outputMint: SOL_MINT,
    inputDecimals: 6,
    outputDecimals: 9,
    expectedInputAmountRaw: "146000000",
    requiredMinimumOutputRaw: "1000000000",
    maximumNetworkFeeLamports: "100000",
    maximumWalletNativeDebitLamportsRaw: "100000",
    ...overrides,
  };
}

function fakeRpc(options: {
  status: () => Promise<unknown>;
  transaction?: () => Promise<unknown>;
}) {
  const statusSpy = vi.fn((..._args: unknown[]) => ({ send: options.status }));
  const transactionSpy = vi.fn((..._args: unknown[]) => ({
    send: options.transaction ?? (async () => null),
  }));
  const rpc = {
    getSignatureStatuses: statusSpy,
    getTransaction: transactionSpy,
  } as unknown as ReconciliationRpc;
  return { rpc, statusSpy, transactionSpy };
}

function finalizedStatus(slot: number, err: unknown = null) {
  return {
    value: [
      {
        slot,
        confirmations: null,
        err,
        confirmationStatus: "finalized",
      },
    ],
  };
}

function receiptResponse(options: {
  signature: string;
  slot: number;
  keys: string[];
  preBalances: Array<number | bigint>;
  postBalances: Array<number | bigint>;
  preTokenBalances: unknown[];
  postTokenBalances: unknown[];
  err?: unknown;
  fee?: number;
}) {
  return {
    slot: options.slot,
    blockTime: 1_760_000_000,
    version: 0,
    transaction: {
      signatures: [options.signature],
      message: {
        header: {
          numRequiredSignatures: 1,
          numReadonlySignedAccounts: 0,
          numReadonlyUnsignedAccounts: 0,
        },
        accountKeys: options.keys,
        recentBlockhash: TEST_BLOCKHASH,
        instructions: [],
      },
    },
    meta: {
      err: options.err ?? null,
      fee: options.fee ?? 5000,
      preBalances: options.preBalances,
      postBalances: options.postBalances,
      preTokenBalances: options.preTokenBalances,
      postTokenBalances: options.postTokenBalances,
      loadedAddresses: { writable: [], readonly: [] },
    },
  };
}

function tokenBalance(options: {
  accountIndex: number;
  mint: string;
  owner: string;
  amount: string;
  decimals: number;
  programId?: string;
}) {
  return {
    accountIndex: options.accountIndex,
    mint: options.mint,
    owner: options.owner,
    programId: options.programId ?? SPL_TOKEN_PROGRAM,
    uiTokenAmount: {
      amount: options.amount,
      decimals: options.decimals,
      uiAmount: null,
      uiAmountString: options.amount,
    },
  };
}

describe("brokerage finalized reconciliation", () => {
  it("keeps pending while signature status is null, confirmed, processed or transaction is missing", async () => {
    for (const statusResponse of [
      { value: [null] },
      { value: [{ slot: 10, confirmations: 1, err: null, confirmationStatus: "confirmed" }] },
      { value: [{ slot: 10, confirmations: 0, err: null, confirmationStatus: "processed" }] },
    ]) {
      const { rpc, statusSpy, transactionSpy } = fakeRpc({
        status: async () => statusResponse,
      });
      const result = await reconcileBrokerageOnChain(reconciliationInput(), rpc);
      expect(result).toEqual({ status: "PENDING" });
      expect(statusSpy).toHaveBeenCalledTimes(1);
      expect(transactionSpy).not.toHaveBeenCalled();
    }

    const missingTx = fakeRpc({
      status: async () => finalizedStatus(10),
      transaction: async () => null,
    });
    await expect(
      reconcileBrokerageOnChain(reconciliationInput(), missingTx.rpc),
    ).resolves.toEqual({ status: "PENDING" });
    expect(missingTx.transactionSpy).toHaveBeenCalledTimes(1);
  });

  it("throws ambiguity/pending error on RPC timeout or malformed status instead of failing", async () => {
    const timeoutRpc = fakeRpc({
      status: async () => {
        throw new Error("request timed out");
      },
    });
    const timeoutError = await captureError(
      reconcileBrokerageOnChain(reconciliationInput(), timeoutRpc.rpc),
    );
    expect(timeoutError).toBeInstanceOf(ReconciliationError);

    const malformedRpc = fakeRpc({ status: async () => ({ value: [] }) });
    const malformedError = await captureError(
      reconcileBrokerageOnChain(reconciliationInput(), malformedRpc.rpc),
    );
    expect(malformedError).toBeInstanceOf(ReconciliationError);
  });

  it("rejects a non-canonical pair before any RPC call", async () => {
    const { rpc, statusSpy } = fakeRpc({ status: async () => finalizedStatus(10) });
    const error = await captureError(
      reconcileBrokerageOnChain(
        reconciliationInput({ inputMint: ASSETS.JUP.mint, outputMint: USDC_MINT }),
        rpc,
      ),
    );
    expect(error).toBeInstanceOf(ReconciliationError);
    expect(statusSpy).not.toHaveBeenCalled();
  });

  it("confirms a finalized SELL receipt when WSOL input and USDC output match the quote", async () => {
    const signature = "4".repeat(88);
    const keys = [wallet.address, "SysvarRent111111111111111111111111111111111", USDC_MINT, attacker.address];
    const tx = receiptResponse({
      signature,
      slot: 321,
      keys,
      preBalances: [
        1_000_000_000,
        2_000_000_000 + 2_039_280,
        2_039_280,
        5_000_000_000 + 2_039_280,
      ],
      postBalances: [
        999_995_000,
        1_000_000_000 + 2_039_280,
        2_039_280,
        6_000_000_000 + 2_039_280,
      ],
      preTokenBalances: [
        tokenBalance({ accountIndex: 1, mint: SOL_MINT, owner: wallet.address, amount: "2000000000", decimals: 9 }),
        tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: wallet.address, amount: "1000000", decimals: 6 }),
        tokenBalance({ accountIndex: 3, mint: SOL_MINT, owner: attacker.address, amount: "5000000000", decimals: 9 }),
      ],
      postTokenBalances: [
        tokenBalance({ accountIndex: 1, mint: SOL_MINT, owner: wallet.address, amount: "1000000000", decimals: 9 }),
        tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: wallet.address, amount: "146000000", decimals: 6 }),
        tokenBalance({ accountIndex: 3, mint: SOL_MINT, owner: attacker.address, amount: "6000000000", decimals: 9 }),
      ],
    });
    const { rpc } = fakeRpc({
      status: async () => finalizedStatus(321),
      transaction: async () => tx,
    });
    const result = await reconcileBrokerageOnChain(reconciliationInput({ signature }), rpc);
    expect(result).toEqual({
      status: "CONFIRMED",
      slot: 321,
      actualInputAmountRaw: "1000000000",
      actualOutputAmountRaw: "145000000",
      networkFeeLamports: "5000",
      actualWalletNativeDebitLamportsRaw: "5000",
    });
  });

  it("confirms a finalized BUY receipt for USDC to wrapped SOL with matching owner and mints", async () => {
    const signature = "4".repeat(88);
    const keys = [
      wallet.address,
      "SysvarRent111111111111111111111111111111111",
      USDC_MINT,
      SOL_MINT,
      attacker.address,
    ];
    const tx = receiptResponse({
      signature,
      slot: 654,
      keys,
      preBalances: [
        1_000_000_000,
        1_000_000,
        2_039_280,
        2_039_280,
        2_000_000_000 + 2_039_280,
      ],
      postBalances: [
        999_995_000,
        1_000_000,
        2_039_280,
        1_000_000_000 + 2_039_280,
        1_000_000_000 + 2_039_280,
      ],
      preTokenBalances: [
        tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: wallet.address, amount: "200000000", decimals: 6 }),
        tokenBalance({ accountIndex: 3, mint: SOL_MINT, owner: wallet.address, amount: "0", decimals: 9 }),
        tokenBalance({ accountIndex: 4, mint: SOL_MINT, owner: attacker.address, amount: "2000000000", decimals: 9 }),
      ],
      postTokenBalances: [
        tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: wallet.address, amount: "54000000", decimals: 6 }),
        tokenBalance({ accountIndex: 3, mint: SOL_MINT, owner: wallet.address, amount: "1000000000", decimals: 9 }),
        tokenBalance({ accountIndex: 4, mint: SOL_MINT, owner: attacker.address, amount: "1000000000", decimals: 9 }),
      ],
    });
    const { rpc } = fakeRpc({
      status: async () => finalizedStatus(654),
      transaction: async () => tx,
    });
    const result = await reconcileBrokerageOnChain(buyReconciliationInput({ signature }), rpc);
    expect(result).toEqual({
      status: "CONFIRMED",
      slot: 654,
      actualInputAmountRaw: "146000000",
      actualOutputAmountRaw: "1000000000",
      networkFeeLamports: "5000",
      actualWalletNativeDebitLamportsRaw: "5000",
    });
  });

  it("marks a finalized meta.err transaction FAILED exactly once with definitive err evidence", async () => {
    const signature = "4".repeat(88);
    const keys = [wallet.address];
    const tx = receiptResponse({
      signature,
      slot: 777,
      keys,
      preBalances: [1_000_000_000],
      postBalances: [999_995_000],
      preTokenBalances: [],
      postTokenBalances: [],
      err: { InstructionError: [0, "Custom"] },
      fee: 5000,
    });
    const { rpc } = fakeRpc({
      status: async () => finalizedStatus(777, { InstructionError: [0, "Custom"] }),
      transaction: async () => tx,
    });
    const result = await reconcileBrokerageOnChain(reconciliationInput({ signature }), rpc);
    expect(result).toEqual({ status: "FAILED", slot: 777, networkFeeLamports: "5000" });
  });

  it("rejects wrong mint, wrong token program or output below the authorized minimum", async () => {
    const signature = "4".repeat(88);
    const keys = [
      wallet.address,
      "SysvarRent111111111111111111111111111111111",
      USDC_MINT,
      SOL_MINT,
      attacker.address,
    ];
    const baseReceipt = (overrides: {
      preTokenBalances: unknown[];
      postTokenBalances: unknown[];
      postBalances?: Array<number | bigint>;
    }) =>
      receiptResponse({
        signature,
        slot: 10,
        keys,
        preBalances: [
          1_000_000_000,
          1_000_000,
          2_039_280,
          2_039_280,
          2_000_000_000 + 2_039_280,
        ],
        postBalances:
          overrides.postBalances ?? [
            999_995_000,
            1_000_000,
            2_039_280,
            1_000_000_000 + 2_039_280,
            1_000_000_000 + 2_039_280,
          ],
        preTokenBalances: overrides.preTokenBalances,
        postTokenBalances: overrides.postTokenBalances,
      });
    const poolBefore = tokenBalance({
      accountIndex: 4,
      mint: SOL_MINT,
      owner: attacker.address,
      amount: "2000000000",
      decimals: 9,
    });

    const cases = [
      // Wrong token program: Token-2022 is not the canonical SOL/USDC SPL token program.
      baseReceipt({
        preTokenBalances: [
          tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: wallet.address, amount: "200000000", decimals: 6 }),
          tokenBalance({
            accountIndex: 3,
            mint: SOL_MINT,
            owner: wallet.address,
            amount: "0",
            decimals: 9,
            programId: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
          }),
          poolBefore,
        ],
        postTokenBalances: [
          tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: wallet.address, amount: "54000000", decimals: 6 }),
          tokenBalance({
            accountIndex: 3,
            mint: SOL_MINT,
            owner: wallet.address,
            amount: "1000000000",
            decimals: 9,
            programId: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
          }),
          tokenBalance({ accountIndex: 4, mint: SOL_MINT, owner: attacker.address, amount: "1000000000", decimals: 9 }),
        ],
      }),
      // Wrong output mint: JUP credited instead of SOL.
      baseReceipt({
        postBalances: [999_995_000, 1_000_000, 2_039_280, 2_039_280, 2_000_000_000 + 2_039_280],
        preTokenBalances: [
          tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: wallet.address, amount: "200000000", decimals: 6 }),
          tokenBalance({ accountIndex: 3, mint: ASSETS.JUP.mint, owner: wallet.address, amount: "0", decimals: 6 }),
          poolBefore,
        ],
        postTokenBalances: [
          tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: wallet.address, amount: "54000000", decimals: 6 }),
          tokenBalance({ accountIndex: 3, mint: ASSETS.JUP.mint, owner: wallet.address, amount: "1000000000", decimals: 6 }),
          tokenBalance({ accountIndex: 4, mint: SOL_MINT, owner: attacker.address, amount: "2000000000", decimals: 9 }),
        ],
      }),
      // Output one atomic unit below the authorized minimum; all native/WSOL flows stay exact.
      baseReceipt({
        postBalances: [
          999_995_000,
          1_000_000,
          2_039_280,
          999_999_999 + 2_039_280,
          1_000_000_001 + 2_039_280,
        ],
        preTokenBalances: [
          tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: wallet.address, amount: "200000000", decimals: 6 }),
          tokenBalance({ accountIndex: 3, mint: SOL_MINT, owner: wallet.address, amount: "0", decimals: 9 }),
          poolBefore,
        ],
        postTokenBalances: [
          tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: wallet.address, amount: "54000000", decimals: 6 }),
          tokenBalance({ accountIndex: 3, mint: SOL_MINT, owner: wallet.address, amount: "999999999", decimals: 9 }),
          tokenBalance({ accountIndex: 4, mint: SOL_MINT, owner: attacker.address, amount: "1000000001", decimals: 9 }),
        ],
      }),
    ];

    for (const tx of cases) {
      const { rpc } = fakeRpc({
        status: async () => finalizedStatus(10),
        transaction: async () => tx,
      });
      expect(
        await captureError(reconcileBrokerageOnChain(buyReconciliationInput({ signature }), rpc)),
      ).toBeInstanceOf(ReconciliationError);
    }
  });

  it("confirms a finalized native-SOL SELL receipt with exact payer debit, proof of USDC account rent and pool WSOL delta", async () => {
    const signature = "4".repeat(88);
    const keys = [wallet.address, "SysvarRent111111111111111111111111111111111", attacker.address];
    const tx = receiptResponse({
      signature,
      slot: 811,
      keys,
      preBalances: [3_000_000_000, 0, 5_000_000_000 + 2_039_280],
      postBalances: [
        3_000_000_000 - (5_000 + 1_000_000_000 + 2_039_280),
        2_039_280,
        6_000_000_000 + 2_039_280,
      ],
      preTokenBalances: [
        tokenBalance({ accountIndex: 2, mint: SOL_MINT, owner: attacker.address, amount: "5000000000", decimals: 9 }),
      ],
      postTokenBalances: [
        tokenBalance({ accountIndex: 1, mint: USDC_MINT, owner: wallet.address, amount: "146000000", decimals: 6 }),
        tokenBalance({ accountIndex: 2, mint: SOL_MINT, owner: attacker.address, amount: "6000000000", decimals: 9 }),
      ],
    });
    const { rpc } = fakeRpc({
      status: async () => finalizedStatus(811),
      transaction: async () => tx,
    });
    const result = await reconcileBrokerageOnChain(reconciliationInput({ signature }), rpc);
    expect(result).toEqual({
      status: "CONFIRMED",
      slot: 811,
      actualInputAmountRaw: "1000000000",
      actualOutputAmountRaw: "146000000",
      networkFeeLamports: "5000",
      actualWalletNativeDebitLamportsRaw: "1002044280",
    });
  });

  it("confirms a finalized native-SOL BUY receipt with a net native credit after the fee", async () => {
    const signature = "4".repeat(88);
    const keys = [wallet.address, "SysvarRent111111111111111111111111111111111", attacker.address];
    const tx = receiptResponse({
      signature,
      slot: 812,
      keys,
      preBalances: [1_000_000_000, 2_039_280, 5_000_000_000 + 2_039_280],
      postBalances: [
        1_000_000_000 - 5_000 + 1_000_000_000,
        2_039_280,
        4_000_000_000 + 2_039_280,
      ],
      preTokenBalances: [
        tokenBalance({ accountIndex: 1, mint: USDC_MINT, owner: wallet.address, amount: "200000000", decimals: 6 }),
        tokenBalance({ accountIndex: 2, mint: SOL_MINT, owner: attacker.address, amount: "5000000000", decimals: 9 }),
      ],
      postTokenBalances: [
        tokenBalance({ accountIndex: 1, mint: USDC_MINT, owner: wallet.address, amount: "54000000", decimals: 6 }),
        tokenBalance({ accountIndex: 2, mint: SOL_MINT, owner: attacker.address, amount: "4000000000", decimals: 9 }),
      ],
    });
    const { rpc } = fakeRpc({
      status: async () => finalizedStatus(812),
      transaction: async () => tx,
    });
    const result = await reconcileBrokerageOnChain(buyReconciliationInput({ signature }), rpc);
    expect(result).toEqual({
      status: "CONFIRMED",
      slot: 812,
      actualInputAmountRaw: "146000000",
      actualOutputAmountRaw: "1000000000",
      networkFeeLamports: "5000",
      actualWalletNativeDebitLamportsRaw: "-999995000",
    });
  });

  it("confirms a BUY into a newly created WSOL account without counting token principal as rent", async () => {
    const signature = "4".repeat(88);
    const RENT = 2_039_280;
    const keys = [
      wallet.address,
      "SysvarRent111111111111111111111111111111111",
      USDC_MINT,
      ASSETS.JUP.mint,
      attacker.address,
    ];
    const tx = receiptResponse({
      signature,
      slot: 813,
      keys,
      preBalances: [1_000_000_000, 1_000_000, RENT, 0, 2_000_000_000 + RENT],
      postBalances: [1_000_000_000 - 5_000 - RENT, 1_000_000, RENT, 1_000_000_000 + RENT, 1_000_000_000 + RENT],
      preTokenBalances: [
        tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: wallet.address, amount: "200000000", decimals: 6 }),
        tokenBalance({ accountIndex: 4, mint: SOL_MINT, owner: attacker.address, amount: "2000000000", decimals: 9 }),
      ],
      postTokenBalances: [
        tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: wallet.address, amount: "54000000", decimals: 6 }),
        tokenBalance({ accountIndex: 3, mint: SOL_MINT, owner: wallet.address, amount: "1000000000", decimals: 9 }),
        tokenBalance({ accountIndex: 4, mint: SOL_MINT, owner: attacker.address, amount: "1000000000", decimals: 9 }),
      ],
    });
    const { rpc } = fakeRpc({
      status: async () => finalizedStatus(813),
      transaction: async () => tx,
    });
    const result = await reconcileBrokerageOnChain(
      buyReconciliationInput({ signature, maximumWalletNativeDebitLamportsRaw: "2044280" }),
      rpc,
    );
    expect(result).toEqual({
      status: "CONFIRMED",
      slot: 813,
      actualInputAmountRaw: "146000000",
      actualOutputAmountRaw: "1000000000",
      networkFeeLamports: "5000",
      actualWalletNativeDebitLamportsRaw: "2044280",
    });
  });

  it("confirms a WSOL SELL that closes its token account, separating only the rent reserve from trade principal", async () => {
    const signature = "4".repeat(88);
    const RENT = 2_039_280;
    const keys = [wallet.address, SOL_MINT, USDC_MINT, attacker.address];
    const tx = receiptResponse({
      signature,
      slot: 814,
      keys,
      preBalances: [1_000_000_000, 1_000_000_000 + RENT, RENT, 5_000_000_000 + RENT],
      postBalances: [1_000_000_000 - 5_000 + RENT, 0, RENT, 6_000_000_000 + RENT],
      preTokenBalances: [
        tokenBalance({ accountIndex: 1, mint: SOL_MINT, owner: wallet.address, amount: "1000000000", decimals: 9 }),
        tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: wallet.address, amount: "1000000", decimals: 6 }),
        tokenBalance({ accountIndex: 3, mint: SOL_MINT, owner: attacker.address, amount: "5000000000", decimals: 9 }),
      ],
      postTokenBalances: [
        tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: wallet.address, amount: "146000000", decimals: 6 }),
        tokenBalance({ accountIndex: 3, mint: SOL_MINT, owner: attacker.address, amount: "6000000000", decimals: 9 }),
      ],
    });
    const { rpc } = fakeRpc({
      status: async () => finalizedStatus(814),
      transaction: async () => tx,
    });
    const result = await reconcileBrokerageOnChain(reconciliationInput({ signature }), rpc);
    expect(result).toEqual({
      status: "CONFIRMED",
      slot: 814,
      actualInputAmountRaw: "1000000000",
      actualOutputAmountRaw: "145000000",
      networkFeeLamports: "5000",
      actualWalletNativeDebitLamportsRaw: "-2034280",
    });
  });

  it("enforces the network-fee cap and wallet-native debit cap independently", async () => {
    const signature = "4".repeat(88);
    const keys = [wallet.address, "SysvarRent111111111111111111111111111111111", attacker.address];
    const receipt = (fee: number) =>
      receiptResponse({
        signature,
        slot: 820,
        keys,
        preBalances: [3_000_000_000, 0, 5_000_000_000 + 2_039_280],
        postBalances: [
          3_000_000_000 - (fee + 1_000_000_000 + 2_039_280),
          2_039_280,
          6_000_000_000 + 2_039_280,
        ],
        preTokenBalances: [
          tokenBalance({ accountIndex: 2, mint: SOL_MINT, owner: attacker.address, amount: "5000000000", decimals: 9 }),
        ],
        postTokenBalances: [
          tokenBalance({ accountIndex: 1, mint: USDC_MINT, owner: wallet.address, amount: "146000000", decimals: 6 }),
          tokenBalance({ accountIndex: 2, mint: SOL_MINT, owner: attacker.address, amount: "6000000000", decimals: 9 }),
        ],
        fee,
      });
    const rpcFor = (fee: number) =>
      fakeRpc({
        status: async () => finalizedStatus(820),
        transaction: async () => receipt(fee),
      }).rpc;

    // Network fee exceeds its dedicated cap while total native debit stays below its own cap.
    expect(
      await captureError(
        reconcileBrokerageOnChain(
          reconciliationInput({
            signature,
            maximumNetworkFeeLamports: "5000",
            maximumWalletNativeDebitLamportsRaw: "2000000000",
          }),
          rpcFor(6000),
        ),
      ),
    ).toBeInstanceOf(ReconciliationError);

    // Network fee is within cap, but fee + trade input + proven wallet token rent exceeds the native debit cap.
    expect(
      await captureError(
        reconcileBrokerageOnChain(
          reconciliationInput({
            signature,
            maximumNetworkFeeLamports: "100000",
            maximumWalletNativeDebitLamportsRaw: "1000000000",
          }),
          rpcFor(6000),
        ),
      ),
    ).toBeInstanceOf(ReconciliationError);

    const confirmed = await reconcileBrokerageOnChain(
      reconciliationInput({
        signature,
        maximumNetworkFeeLamports: "100000",
        maximumWalletNativeDebitLamportsRaw: "1002045280",
      }),
      rpcFor(6000),
    );
    expect(confirmed).toEqual({
      status: "CONFIRMED",
      slot: 820,
      actualInputAmountRaw: "1000000000",
      actualOutputAmountRaw: "146000000",
      networkFeeLamports: "6000",
      actualWalletNativeDebitLamportsRaw: "1002045280",
    });
  });

  it("rejects ambiguous native-SOL evidence: unproven pool flow, extra lamport debit or failed-tx debit beyond fee", async () => {
    const signature = "4".repeat(88);

    // Native lamports left the wallet and USDC arrived, but no WSOL token flow proves the SOL destination.
    const noPoolFlow = receiptResponse({
      signature,
      slot: 10,
      keys: [wallet.address, "SysvarRent111111111111111111111111111111111", USDC_MINT],
      preBalances: [2_000_000_000, 1_000_000, 2_039_280],
      postBalances: [999_995_000, 1_000_000, 2_039_280],
      preTokenBalances: [
        tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: wallet.address, amount: "1000000", decimals: 6 }),
      ],
      postTokenBalances: [
        tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: wallet.address, amount: "146000000", decimals: 6 }),
      ],
    });
    const noPoolFlowRpc = fakeRpc({
      status: async () => finalizedStatus(10),
      transaction: async () => noPoolFlow,
    });
    expect(
      await captureError(reconcileBrokerageOnChain(reconciliationInput({ signature }), noPoolFlowRpc.rpc)),
    ).toBeInstanceOf(ReconciliationError);

    // Extra unproven 0.001 SOL debit paid to a third account while the proven trade flow is unchanged.
    const extraDebit = receiptResponse({
      signature,
      slot: 11,
      keys: [wallet.address, "SysvarRent111111111111111111111111111111111", attacker.address, JUPITER_V6_PROGRAM],
      preBalances: [3_000_000_000, 0, 5_000_000_000 + 2_039_280, 0],
      postBalances: [
        3_000_000_000 - (5_000 + 1_000_000_000 + 2_039_280 + 1_000_000),
        2_039_280,
        6_000_000_000 + 2_039_280,
        1_000_000,
      ],
      preTokenBalances: [
        tokenBalance({ accountIndex: 2, mint: SOL_MINT, owner: attacker.address, amount: "5000000000", decimals: 9 }),
      ],
      postTokenBalances: [
        tokenBalance({ accountIndex: 1, mint: USDC_MINT, owner: wallet.address, amount: "146000000", decimals: 6 }),
        tokenBalance({ accountIndex: 2, mint: SOL_MINT, owner: attacker.address, amount: "6000000000", decimals: 9 }),
      ],
    });
    const extraDebitRpc = fakeRpc({
      status: async () => finalizedStatus(11),
      transaction: async () => extraDebit,
    });
    expect(
      await captureError(reconcileBrokerageOnChain(reconciliationInput({ signature }), extraDebitRpc.rpc)),
    ).toBeInstanceOf(ReconciliationError);

    // A failed receipt must debit exactly the network fee; extra debit is unproven.
    const failedBeyondFee = receiptResponse({
      signature,
      slot: 12,
      keys: [wallet.address],
      preBalances: [1_000_000_000],
      postBalances: [1_000_000_000 - 5_000 - 1_000],
      preTokenBalances: [],
      postTokenBalances: [],
      err: { InstructionError: [0, "Custom"] },
      fee: 5000,
    });
    const failedBeyondFeeRpc = fakeRpc({
      status: async () => finalizedStatus(12, { InstructionError: [0, "Custom"] }),
      transaction: async () => failedBeyondFee,
    });
    expect(
      await captureError(reconcileBrokerageOnChain(reconciliationInput({ signature }), failedBeyondFeeRpc.rpc)),
    ).toBeInstanceOf(ReconciliationError);
  });

  it("rejects receipts with mismatched owner, slot or meta.err evidence", async () => {
    const signature = "4".repeat(88);
    const keys = [
      wallet.address,
      "SysvarRent111111111111111111111111111111111",
      USDC_MINT,
      SOL_MINT,
      attacker.address,
    ];

    const wrongOwner = receiptResponse({
      signature,
      slot: 10,
      keys,
      preBalances: [
        1_000_000_000,
        1_000_000,
        2_039_280,
        2_039_280,
        2_000_000_000 + 2_039_280,
      ],
      postBalances: [
        999_995_000,
        1_000_000,
        2_039_280,
        1_000_000_000 + 2_039_280,
        1_000_000_000 + 2_039_280,
      ],
      preTokenBalances: [
        tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: attacker.address, amount: "200000000", decimals: 6 }),
        tokenBalance({ accountIndex: 3, mint: SOL_MINT, owner: wallet.address, amount: "0", decimals: 9 }),
        tokenBalance({ accountIndex: 4, mint: SOL_MINT, owner: attacker.address, amount: "2000000000", decimals: 9 }),
      ],
      postTokenBalances: [
        tokenBalance({ accountIndex: 2, mint: USDC_MINT, owner: attacker.address, amount: "54000000", decimals: 6 }),
        tokenBalance({ accountIndex: 3, mint: SOL_MINT, owner: wallet.address, amount: "1000000000", decimals: 9 }),
        tokenBalance({ accountIndex: 4, mint: SOL_MINT, owner: attacker.address, amount: "1000000000", decimals: 9 }),
      ],
    });
    const wrongOwnerRpc = fakeRpc({
      status: async () => finalizedStatus(10),
      transaction: async () => wrongOwner,
    });
    expect(
      await captureError(reconcileBrokerageOnChain(buyReconciliationInput({ signature }), wrongOwnerRpc.rpc)),
    ).toBeInstanceOf(ReconciliationError);

    const wrongSlotRpc = fakeRpc({
      status: async () => finalizedStatus(11),
      transaction: async () => wrongOwner,
    });
    expect(
      await captureError(reconcileBrokerageOnChain(buyReconciliationInput({ signature }), wrongSlotRpc.rpc)),
    ).toBeInstanceOf(ReconciliationError);

    const errMismatchRpc = fakeRpc({
      status: async () => finalizedStatus(10),
      transaction: async () =>
        receiptResponse({
          signature,
          slot: 10,
          keys: [wallet.address],
          preBalances: [1_000_000_000],
          postBalances: [999_995_000],
          preTokenBalances: [],
          postTokenBalances: [],
          err: { InstructionError: [0, "Custom"] },
        }),
    });
    expect(
      await captureError(reconcileBrokerageOnChain(reconciliationInput({ signature }), errMismatchRpc.rpc)),
    ).toBeInstanceOf(ReconciliationError);
  });
});

describe("brokerage execution ledger cost-cap contract", () => {
  it("stores both caps separately and rejects malformed or inverted bounds", async () => {
    const ledger = new MemoryExecutionLedger({ now: () => NOW });
    const baseClaim = {
      ownerUserId: "did:privy:testuser123",
      walletAddress: wallet.address,
      quoteId: "quote-ledger-caps",
      providerRequestId: "req-ledger-caps",
      signature: "4".repeat(88),
      messageFingerprint: "A".repeat(43),
      inputMint: SOL_MINT,
      outputMint: USDC_MINT,
      inputDecimals: 9,
      outputDecimals: 6,
      inputAmountRaw: "1000000000",
      requiredMinimumOutputRaw: "145000000",
      maximumNetworkFeeLamports: "5000",
      maximumWalletNativeDebitLamportsRaw: "9000000",
      orderExpiresAt: new Date(NOW + 60_000).toISOString(),
      expiresAt: NOW + 60_000,
    };
    const claimed = await ledger.claim(baseClaim);
    expect(claimed.claimed).toBe(true);
    expect(claimed.record.maximumNetworkFeeLamports).toBe("5000");
    expect(claimed.record.maximumWalletNativeDebitLamportsRaw).toBe("9000000");

    const invalidBounds = [
      { maximumNetworkFeeLamports: "0", maximumWalletNativeDebitLamportsRaw: "9000000" },
      { maximumNetworkFeeLamports: "9000001", maximumWalletNativeDebitLamportsRaw: "9000000" },
      { maximumNetworkFeeLamports: "5000", maximumWalletNativeDebitLamportsRaw: "0" },
      { maximumNetworkFeeLamports: "5000", maximumWalletNativeDebitLamportsRaw: "4999" },
      { maximumNetworkFeeLamports: "01", maximumWalletNativeDebitLamportsRaw: "9000000" },
      {
        maximumNetworkFeeLamports: "18446744073709551616",
        maximumWalletNativeDebitLamportsRaw: "18446744073709551616",
      },
    ];
    for (const [index, caps] of invalidBounds.entries()) {
      const providerRequestId = `req-invalid-caps-${index}`;
      const error = await captureError(
        ledger.claim({
          ...baseClaim,
          ...caps,
          providerRequestId,
          signature: `${"4".repeat(86)}${index + 1}${index + 1}`,
        }),
      );
      expect(error).toBeInstanceOf(ExecutionLedgerError);
      expect((error as ExecutionLedgerError).code).toBe("INVALID_COST_CAPS");
      await expect(ledger.get(providerRequestId)).resolves.toBeNull();
    }
  });
});

function executionFixture(options: {
  auth?: SigningAuthorization;
  signedTransaction?: string;
  now?: () => number;
  blockHeight?: () => Promise<bigint | null>;
  provider?: ReturnType<typeof vi.fn>;
  reconcile?: ReturnType<typeof vi.fn>;
} = {}) {
  const signedTransaction =
    options.signedTransaction ?? signedTransactionBase64(messageBytes, wallet);
  const signature = signatureFromSignedTransaction(signedTransaction);
  const ledger = new MemoryExecutionLedger({ now: options.now ?? (() => NOW) });
  const provider =
    options.provider ??
    vi.fn(async (): Promise<ProviderExecutionResult> => ({ status: "Success", signature }));
  const reconcile =
    options.reconcile ?? vi.fn(async (): Promise<ReconciliationResult> => ({ status: "PENDING" }));
  const deps: ExecutionDependencies = {
    now: options.now ?? (() => NOW),
    blockHeight: options.blockHeight ?? (async () => 100n),
    ledger,
    assertSigned: verifySignedTransaction,
    executeProvider: provider as unknown as ExecutionDependencies["executeProvider"],
    reconcile: reconcile as unknown as ExecutionDependencies["reconcile"],
  };
  const auth =
    options.auth ??
    issueAuthorization({
      messageFingerprint: fingerprintTransactionMessage(signedTransaction),
    });
  const input = {
    accountId: "did:privy:testuser123",
    walletAddress: wallet.address,
    authorization: auth,
    signedTransaction,
  };
  return { ledger, provider, reconcile, deps, input, signature };
}

describe("brokerage single-submit execution", () => {
  it("rejects expired authorization before claiming the ledger or calling the provider", async () => {
    for (const now of [NOW + 60_000, NOW + 60_001]) {
      const fixture = executionFixture({ now: () => now });
      const error = await captureError(executeBrokerageOnce(fixture.input, fixture.deps));
      expect(error).toBeInstanceOf(BrokerageNotSubmittedError);
      expectBrokerageError((error as BrokerageNotSubmittedError).reason, "ORDER_EXPIRED", 409);
      expect(fixture.provider).not.toHaveBeenCalled();
      expect(fixture.reconcile).not.toHaveBeenCalled();
      await expect(fixture.ledger.get("req-1")).resolves.toBeNull();
    }
  });

  it("rejects invalid or inverted cost caps before claiming the ledger or calling the provider", async () => {
    const validAuth = issueAuthorization({
      maximumNetworkFeeLamports: "5000",
      maximumWalletNativeDebitLamportsRaw: "9000000",
    });
    for (const overrides of [
      { maximumNetworkFeeLamports: "0" },
      { maximumNetworkFeeLamports: "9000001" },
      { maximumWalletNativeDebitLamportsRaw: "4999" },
      { maximumNetworkFeeLamports: "not-a-number" },
    ]) {
      const auth = { ...validAuth, ...overrides } as SigningAuthorization;
      const fixture = executionFixture({ auth });
      const error = await captureError(executeBrokerageOnce(fixture.input, fixture.deps));
      expect(error).toBeInstanceOf(BrokerageNotSubmittedError);
      expectBrokerageError((error as BrokerageNotSubmittedError).reason, "TRANSACTION_MISMATCH", 409);
      expect(fixture.provider).not.toHaveBeenCalled();
      expect(fixture.reconcile).not.toHaveBeenCalled();
      await expect(fixture.ledger.get("req-1")).resolves.toBeNull();
    }
  });

  it("passes distinct network-fee and wallet-native debit caps through ledger and reconciliation", async () => {
    const signedTransaction = signedTransactionBase64(messageBytes, wallet);
    const auth = issueAuthorization({
      messageFingerprint: fingerprintTransactionMessage(signedTransaction),
      maximumNetworkFeeLamports: "7000",
      maximumWalletNativeDebitLamportsRaw: "900000000",
    });
    const fixture = executionFixture({ auth, signedTransaction });
    const outcome = await executeBrokerageOnce(fixture.input, fixture.deps);
    expect(outcome.status).toBe("PENDING");

    const record = await fixture.ledger.get("req-1");
    expect(record?.maximumNetworkFeeLamports).toBe("7000");
    expect(record?.maximumWalletNativeDebitLamportsRaw).toBe("900000000");
    expect(fixture.reconcile).toHaveBeenCalledWith(
      expect.objectContaining({
        maximumNetworkFeeLamports: "7000",
        maximumWalletNativeDebitLamportsRaw: "900000000",
      }),
    );
    expect(fixture.provider).toHaveBeenCalledTimes(1);
  });

  it("rejects expired block height before claiming the ledger or calling the provider", async () => {
    const fixture = executionFixture({
      now: () => NOW + 500,
      blockHeight: async () => 151n,
    });
    const error = await captureError(executeBrokerageOnce(fixture.input, fixture.deps));
    expect(error).toBeInstanceOf(BrokerageNotSubmittedError);
    expectBrokerageError((error as BrokerageNotSubmittedError).reason, "ORDER_EXPIRED", 409);
    expect(fixture.provider).not.toHaveBeenCalled();
    await expect(fixture.ledger.get("req-1")).resolves.toBeNull();
  });

  it("submits once and treats duplicate calls as read-only reconciliation", async () => {
    let reconcileResult: ReconciliationResult = { status: "PENDING" };
    const reconcile = vi.fn(async (): Promise<ReconciliationResult> => reconcileResult);
    const fixture = executionFixture({ reconcile });

    const first = await executeBrokerageOnce(fixture.input, fixture.deps);
    expect(first).toEqual({
      status: "PENDING",
      requestId: "req-1",
      signature: fixture.signature,
    });
    expect(fixture.provider).toHaveBeenCalledTimes(1);
    expect(fixture.provider).toHaveBeenCalledWith({
      signedTransaction: fixture.input.signedTransaction,
      requestId: "req-1",
    });

    const second = await executeBrokerageOnce(fixture.input, fixture.deps);
    expect(second.status).toBe("PENDING");
    expect(fixture.provider).toHaveBeenCalledTimes(1);
    expect(reconcile).toHaveBeenCalledTimes(2);

    reconcileResult = {
      status: "CONFIRMED",
      slot: 900,
      actualInputAmountRaw: "1000000000",
      actualOutputAmountRaw: "146000000",
      networkFeeLamports: "5000",
      actualWalletNativeDebitLamportsRaw: "5000",
    };
    const third = await executeBrokerageOnce(fixture.input, fixture.deps);
    expect(third).toEqual({
      status: "CONFIRMED",
      requestId: "req-1",
      signature: fixture.signature,
      actualInputAmountRaw: "1000000000",
      actualOutputAmountRaw: "146000000",
      actualNetworkFeeLamports: "5000",
      slot: 900,
    });
    expect(fixture.provider).toHaveBeenCalledTimes(1);
    expect(reconcile).toHaveBeenCalledTimes(3);

    const fourth = await executeBrokerageOnce(fixture.input, fixture.deps);
    expect(fourth.status).toBe("CONFIRMED");
    expect(fixture.provider).toHaveBeenCalledTimes(1);
    expect(reconcile).toHaveBeenCalledTimes(3);
  });

  it("keeps PENDING after a provider timeout and never re-submits the same order", async () => {
    const timeoutProvider = vi.fn(async (): Promise<ProviderExecutionResult> => {
      throw new Error("provider timeout");
    });
    const fixture = executionFixture({ provider: timeoutProvider });
    const first = await executeBrokerageOnce(fixture.input, fixture.deps);
    expect(first.status).toBe("PENDING");
    expect(timeoutProvider).toHaveBeenCalledTimes(1);
    const record = await fixture.ledger.get("req-1");
    expect(record?.status).toBe("UNKNOWN");

    const second = await executeBrokerageOnce(fixture.input, fixture.deps);
    expect(second.status).toBe("PENDING");
    expect(timeoutProvider).toHaveBeenCalledTimes(1);
    expect(fixture.reconcile).toHaveBeenCalledTimes(2);
  });

  it("keeps PENDING when reconciliation times out and settles only from finalized evidence", async () => {
    const failingReconcile = vi.fn(async (): Promise<ReconciliationResult> => {
      throw new ReconciliationError({ cause: new Error("rpc timeout") });
    });
    const fixture = executionFixture({ reconcile: failingReconcile });
    const outcome = await executeBrokerageOnce(fixture.input, fixture.deps);
    expect(outcome.status).toBe("PENDING");
    const record = await fixture.ledger.get("req-1");
    expect(record?.status).toBe("SUBMITTED");

    failingReconcile.mockResolvedValueOnce({
      status: "FAILED",
      slot: 901,
      networkFeeLamports: "5000",
    });
    const failed = await executeBrokerageOnce(fixture.input, fixture.deps);
    expect(failed).toEqual({
      status: "FAILED",
      requestId: "req-1",
      signature: fixture.signature,
      networkFeeLamports: "5000",
    });
  });

  it("rejects a duplicate provider request id carrying different signed bytes", async () => {
    const fixture = executionFixture();
    await executeBrokerageOnce(fixture.input, fixture.deps);

    const otherMessage = buildMessageBytes(wallet.address, new Uint8Array([9, 9, 9]));
    const otherSigned = signedTransactionBase64(otherMessage, wallet);
    const otherAuth = issueAuthorization({
      providerRequestId: "req-1",
      messageFingerprint: fingerprintTransactionMessage(otherSigned),
    });
    const error = await captureError(
      executeBrokerageOnce(
        {
          ...fixture.input,
          authorization: otherAuth,
          signedTransaction: otherSigned,
        },
        fixture.deps,
      ),
    );
    expect(error).toBeInstanceOf(ExecutionLedgerError);
    expect((error as ExecutionLedgerError).code).toBe("SIGNATURE_CONFLICT");
    expect(fixture.provider).toHaveBeenCalledTimes(1);
  });

  it("rejects modified signed bytes before any durable claim or provider call", async () => {
    const fixture = executionFixture();
    const decoded = Buffer.from(fixture.input.signedTransaction, "base64");
    decoded[decoded.length - 2] ^= 0x01;
    const error = await captureError(
      executeBrokerageOnce(
        { ...fixture.input, signedTransaction: decoded.toString("base64") },
        fixture.deps,
      ),
    );
    expect(error).toBeInstanceOf(BrokerageNotSubmittedError);
    expectTransactionError((error as BrokerageNotSubmittedError).reason, "MESSAGE_MISMATCH");
    expect(fixture.provider).not.toHaveBeenCalled();
    await expect(fixture.ledger.get("req-1")).resolves.toBeNull();
  });
});
