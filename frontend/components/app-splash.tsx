"use client";

import { useEffect, useState } from "react";
import { FlowMark } from "@/components/flow-mark";
import { pickSplashQuote } from "@/lib/splash-quotes";
import { cn } from "@/lib/utils";

type Props = {
  /** When true, begin fade-out (parent removes after transition). */
  exiting?: boolean;
  className?: string;
  /** Fill the phone screen. The computer splash fills the browser window. */
  contained?: boolean;
};

export const SPLASH_MIN_MS = 6000;
export const SPLASH_FADE_MS = 700;

/**
 * Full-screen black splash: Flow in front of the logo, then Welcome and a calm quote.
 * Used in browser / as a soft bridge after the desktop native splash.
 */
export function AppSplash({ exiting = false, className, contained = false }: Props) {
  const [entered, setEntered] = useState(false);
  const [quote, setQuote] = useState("");
  const [quoteVisible, setQuoteVisible] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setEntered(true), 40);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    let cancelled = false;

    function cycle() {
      if (cancelled) return;
      setQuoteVisible(false);
      window.setTimeout(() => {
        if (cancelled) return;
        setQuote((prev) => pickSplashQuote(prev));
        setQuoteVisible(true);
      }, 400);
    }

    cycle();
    const id = window.setInterval(cycle, 6500);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  return (
    <div
      className={cn(
        contained
          ? "absolute inset-0 z-[80] flex flex-col items-center justify-center bg-black text-white transition-opacity duration-500"
          : "fixed inset-0 z-[100] flex flex-col items-center justify-center bg-black text-white transition-opacity duration-500",
        exiting ? "opacity-0 pointer-events-none" : "opacity-100",
        className
      )}
      aria-busy={!exiting}
      aria-live="polite"
    >
      <div className="flex max-w-xl flex-col items-center px-8 text-center">
        <FlowMark size={contained ? "phone" : "hero"} entered={entered && !exiting} />
        <p
          className={cn(
            "mt-1 font-medium uppercase tracking-[0.32em] text-white/75 transition-opacity delay-300",
            contained ? "text-sm" : "text-[clamp(0.95rem,1.7vw,1.15rem)]",
            entered && !exiting ? "opacity-100" : "opacity-0"
          )}
          style={{ transitionDuration: "1.2s" }}
        >
          Welcome
        </p>
        <div className="mt-9 min-h-[3.5rem] max-w-sm px-2">
          <p
            className={cn(
              "italic leading-relaxed text-white/60 transition-opacity duration-700",
            contained ? "text-sm" : "text-[clamp(0.9rem,1.5vw,1.05rem)]",
              quoteVisible && !exiting ? "opacity-100" : "opacity-0"
            )}
          >
            {quote}
          </p>
        </div>
      </div>
      <p
        className={cn(
          "absolute text-[10px] uppercase tracking-[0.14em] text-white/30 transition-opacity duration-1000 delay-1000",
          contained ? "bottom-[max(1.25rem,env(safe-area-inset-bottom))]" : "bottom-8",
          entered && !exiting ? "opacity-100" : "opacity-0"
        )}
      >
        Starting your private workspace…
      </p>
    </div>
  );
}
