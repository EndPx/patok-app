export const U64_MAX = (1n << 64n) - 1n;

export class AtomicInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AtomicInputError";
  }
}

const DECIMAL_RE = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;

/**
 * Convert a human decimal string such as "0.1" into base units using string
 * arithmetic only. Floats never touch token amounts.
 */
export function parseDecimalToAtomic(value: string, decimals: number): bigint {
  if (typeof value !== "string") throw new AtomicInputError("Enter a decimal string.");
  const trimmed = value.trim();
  if (!DECIMAL_RE.test(trimmed)) {
    throw new AtomicInputError("Enter a positive decimal without an exponent, such as 0.1.");
  }
  const [whole, fraction = ""] = trimmed.split(".");
  if (fraction.length > decimals) {
    throw new AtomicInputError(`This asset allows at most ${decimals} decimal places.`);
  }
  const padded = fraction.padEnd(decimals, "0");
  const atomic = BigInt(whole + padded);
  if (atomic <= 0n) throw new AtomicInputError("Amount must be greater than zero.");
  if (atomic > U64_MAX) throw new AtomicInputError("Amount exceeds the unsigned 64-bit limit.");
  return atomic;
}

export function assertAtomicString(value: string): bigint {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d*)$/.test(value)) {
    throw new AtomicInputError("Atomic units must be a canonical integer string.");
  }
  if (value.length > 20) throw new AtomicInputError("Atomic units exceed the unsigned 64-bit limit.");
  const atomic = BigInt(value);
  if (atomic > U64_MAX) throw new AtomicInputError("Atomic units exceed the unsigned 64-bit limit.");
  return atomic;
}

/** Exact base-unit integer to plain decimal string, e.g. 5450000 -> "5.45". */
export function formatUnits(atomic: bigint, decimals: number): string {
  const negative = atomic < 0n;
  const abs = negative ? -atomic : atomic;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const fraction = (abs % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

/**
 * Format base units for the Indonesian UI: "." groups thousands and "," is the
 * decimal separator. Rounding is half-up on the decimal string, never via float.
 */
export function formatAtomicId(
  atomic: bigint,
  decimals: number,
  options: { maxFractionDigits?: number; sign?: boolean } = {},
): string {
  const maxFractionDigits = options.maxFractionDigits ?? decimals;
  const negative = atomic < 0n;
  let abs = negative ? -atomic : atomic;
  const base = 10n ** BigInt(decimals);
  let whole = abs / base;
  const fracRaw = (abs % base).toString().padStart(decimals, "0");
  let frac = fracRaw;
  if (fracRaw.length > maxFractionDigits) {
    const kept = fracRaw.slice(0, maxFractionDigits);
    const nextDigit = Number(fracRaw[maxFractionDigits]);
    frac = kept;
    if (nextDigit >= 5) {
      // Add one unit at the last kept decimal position.
      const scale = 10n ** BigInt(maxFractionDigits);
      const rounded = (abs / 10n ** BigInt(decimals - maxFractionDigits)) + 1n;
      whole = rounded / scale;
      frac = (rounded % scale).toString().padStart(maxFractionDigits, "0");
    }
  }
  frac = frac.slice(0, maxFractionDigits).replace(/0+$/, "");
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const body = `${grouped}${frac ? `.${frac}` : ""}`;
  if (negative) return `-${body}`;
  if (options.sign && atomic > 0n) return `+${body}`;
  return body;
}

export function formatSignedDeltaId(atomic: bigint, decimals: number, maxFractionDigits = 4): string {
  if (atomic === 0n) return `0 USDC`;
  const body = formatAtomicId(atomic < 0n ? -atomic : atomic, decimals, { maxFractionDigits });
  return `${atomic > 0n ? "+" : "−"}${body} USDC`;
}

/** Convert a JS price number (provider JSON) into a fixed-point BigInt at 12 decimals. */
export function priceToScaled(price: number, scaleDecimals = 12): bigint {
  if (!Number.isFinite(price) || price <= 0) throw new AtomicInputError("Invalid price.");
  const text = price.toString();
  if (/e/i.test(text)) {
    const [mantissa, expText] = text.split(/e/i);
    const exp = Number(expText);
    const negativeExp = exp < 0;
    const [w, f = ""] = mantissa.split(".");
    const digits = w + f;
    const pointPos = w.length + exp;
    let normalized: string;
    if (pointPos <= 0) normalized = `0.${"0".repeat(-pointPos)}${digits}`;
    else if (pointPos >= digits.length) normalized = `${digits}${"0".repeat(pointPos - digits.length)}`;
    else normalized = `${digits.slice(0, pointPos)}.${digits.slice(pointPos)}`;
    void negativeExp;
    return parsePositiveDecimalScaled(normalized, scaleDecimals);
  }
  return parsePositiveDecimalScaled(text, scaleDecimals);
}

function parsePositiveDecimalScaled(value: string, scaleDecimals: number): bigint {
  const [whole, frac = ""] = value.split(".");
  const padded = frac.slice(0, scaleDecimals).padEnd(scaleDecimals, "0");
  const scale = 10n ** BigInt(scaleDecimals);
  const result = BigInt(whole || "0") * scale + BigInt(padded || "0");
  if (result <= 0n) throw new AtomicInputError("Invalid price.");
  return result;
}

/**
 * Reference output from CoinGecko USD prices:
 * floor(inAtomic / 10^inDecimals * solUsd / usdcUsd * 10^outDecimals)
 */
export function computeReferenceOutput(
  inAtomic: bigint,
  solUsd: number,
  usdcUsd: number,
  inDecimals: number,
  outDecimals: number,
): bigint {
  const priceScale = 12;
  const sol = priceToScaled(solUsd, priceScale);
  const usdc = priceToScaled(usdcUsd, priceScale);
  const numerator = inAtomic * sol * 10n ** BigInt(outDecimals) * 10n ** BigInt(priceScale);
  const denominator = 10n ** BigInt(inDecimals) * usdc * 10n ** BigInt(priceScale);
  return numerator / denominator;
}

/** Signed basis points of threshold relative to reference, rounded toward zero. */
export function gapBps(thresholdAtomic: bigint, referenceAtomic: bigint): bigint {
  if (referenceAtomic <= 0n) return 0n;
  return ((thresholdAtomic - referenceAtomic) * 10_000n) / referenceAtomic;
}
