import type { Metadata } from "next";
import "@fontsource-variable/montserrat";
import "@fontsource/space-mono/latin-400.css";
import "@fontsource/space-mono/latin-700.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Patok | Solana Market & Quote Review",
  description: "Read Solana markets and review indicative SOL to USDC quotes against your minimum.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
