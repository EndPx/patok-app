import { getPublicSolanaBalance, walletAddressSchema } from "@/lib/providers/solana-wallet";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const input = walletAddressSchema.safeParse(new URL(request.url).searchParams.get("address"));
  if (!input.success) {
    return Response.json({ error: "Enter a Solana public address." }, { status: 400 });
  }
  try {
    const balance = await getPublicSolanaBalance(input.data);
    return Response.json(balance, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Solana RPC balance is unavailable." }, { status: 503 });
  }
}
