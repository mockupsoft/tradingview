import type { Metadata } from "next";
import Link from "next/link";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Portal — Retest & Raporlar",
  description:
    "1H OHLCV retest motoru, TradingView görsel katmanı, koşu geçmişi ve karşılaştırma.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="tr">
      <body
        className={`${geistSans.variable} ${geistMono.variable} min-h-screen bg-zinc-950 text-zinc-100 antialiased`}
      >
        <header className="border-b border-zinc-800 bg-zinc-950/90 backdrop-blur">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-4">
            <Link href="/" className="text-lg font-semibold tracking-tight">
              Portal
            </Link>
            <nav className="flex flex-wrap gap-4 text-sm text-zinc-400">
              <Link href="/" className="hover:text-zinc-100">
                Koşular
              </Link>
              <Link href="/runs/new" className="hover:text-zinc-100">
                Yeni retest
              </Link>
              <Link href="/compare" className="hover:text-zinc-100">
                Karşılaştır
              </Link>
              <Link
                href="/docs/parity"
                className="hover:text-zinc-100"
              >
                TV parity
              </Link>
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
      </body>
    </html>
  );
}
