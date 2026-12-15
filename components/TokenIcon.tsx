import type { AssetSymbol } from "@/lib/domain/assets";

export function TokenIcon({ symbol, small = false }: { symbol: AssetSymbol; small?: boolean }) {
  const size = small ? 24 : 32;
  return (
    <img
      className={small ? "asset-icon asset-icon-small" : "asset-icon"}
      src={`/tokens/${symbol.toLowerCase()}.png`}
      alt=""
      width={size}
      height={size}
    />
  );
}
