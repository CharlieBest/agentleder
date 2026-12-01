import "./globals.css";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata = { title: "AgentLedger", description: "Local control plane for AI coding agents" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans">
        <header className="border-b border-stone-200 dark:border-stone-800">
          <div className="mx-auto flex max-w-7xl items-baseline gap-6 px-4 py-3">
            <span className="font-semibold tracking-tight">AgentLedger</span>
            <nav className="flex gap-4 text-sm">
              <Link href="/" className="hover:underline">Activity</Link>
              <Link href="/spend" className="hover:underline">Spend</Link>
              <Link href="/report" className="hover:underline">Report</Link>
              <Link href="/requests" className="hover:underline">Requests</Link>
            </nav>
            <span className="ml-auto text-xs text-stone-500">local · 127.0.0.1</span>
          </div>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
      </body>
    </html>
  );
}
