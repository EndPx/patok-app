import type { Metadata } from "next";
import "./globals.css";
import "./tailwind.css";

export const metadata: Metadata = {
  title: "Patok | Solana Market & Quote Review",
  description:
    "Read Solana markets, browse crypto and tokenized stocks, review indicative SOL to USDC quotes, and connect AI agents over MCP.",
};

const themeScript = `(function(){try{var t=localStorage.getItem("patok-theme");if(t==="light"||t==="dark"){document.documentElement.dataset.theme=t;}}catch(e){}})();`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
