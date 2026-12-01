"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-renders the server component on an interval so new proxy rows appear without a reload. */
export function AutoRefresh({ ms = 3000 }: { ms?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), ms);
    return () => clearInterval(t);
  }, [router, ms]);
  return null;
}
