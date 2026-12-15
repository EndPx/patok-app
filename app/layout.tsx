import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Patok | Solana Market & Quote Review",
  description: "Read Solana markets and review indicative SOL to USDC quotes against your minimum.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
