"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Languages, Loader2 } from "lucide-react";
import { useI18n } from "@/lib/i18n/client";
import { LOCALE_COOKIE } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function LanguageSwitch({ className, dark }: { className?: string; dark?: boolean }) {
  const { locale } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const next = locale === "ar" ? "en" : "ar";
  return (
    <button
      type="button"
      disabled={pending}
      aria-busy={pending}
      // Set the cookie right here and re-render once. (Before: a server action round-trip,
      // then a separate refresh — two trips to the server before anything changed.)
      onClick={() => {
        document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
        start(() => router.refresh());
      }}
      className={cn(
        "inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition disabled:opacity-70",
        dark ? "text-ink-300 hover:bg-ink-800 hover:text-white" : "text-fg-2 hover:bg-ivory-200",
        className,
      )}
    >
      {pending ? <Loader2 className="size-4 animate-spin" /> : <Languages className="size-4" />}
      {next === "en" ? "English" : "العربية"}
    </button>
  );
}
