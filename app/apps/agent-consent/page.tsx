import type { Metadata } from "next";
import { AgentConsent } from "./consent";

export const metadata: Metadata = {
  title: "Authorize an agent | Patok",
  referrer: "no-referrer",
};

export default async function AgentConsentPage({ searchParams }: {
  searchParams: Promise<{ external_auth_id?: string | string[] }>;
}) {
  const { external_auth_id: requestId } = await searchParams;
  const externalAuthId = typeof requestId === "string" ? requestId.trim() : "";
  return <AgentConsent key={externalAuthId} externalAuthId={externalAuthId} />;
}
