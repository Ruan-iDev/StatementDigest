"use client";

import { cn } from "@/lib/utils";

type Props = {
  /** hero is the opening splash. welcome is the sign-in screen. phone fits the phone screen. */
  size?: "hero" | "welcome" | "phone";
  entered?: boolean;
  className?: string;
};

/**
 * App name in front, logo held behind it. The rings stay quiet so the word reads first.
 */
export function FlowMark({ size = "hero", entered = true, className }: Props) {
  const hero = size === "hero";
  const phone = size === "phone";
  return (
    <div
      className={cn(
        "relative grid place-items-center",
        phone ? "w-full max-w-[17rem]" : hero ? "w-[min(520px,92vw)]" : "w-[min(420px,90vw)]",
        "transition-all ease-out",
        entered ? "scale-100 opacity-100" : "scale-[0.97] opacity-0",
        className
      )}
      style={{ transitionDuration: "1.4s" }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/splash-logo.svg"
        alt=""
        aria-hidden
        className={cn(
          "pointer-events-none absolute left-1/2 top-1/2 h-auto -translate-x-1/2 -translate-y-1/2 select-none",
          phone ? "w-36 opacity-40" : hero ? "w-[min(280px,54vw)] opacity-40" : "w-[min(210px,46vw)] opacity-[0.36]"
        )}
      />
      <p
        className={cn(
          "flow-wordmark relative px-3 py-1 leading-[0.8]",
          phone ? "text-[4.75rem]" : hero ? "text-[clamp(6.75rem,18vw,9.5rem)]" : "text-[clamp(5.25rem,16vw,7.5rem)]"
        )}
      >
        Flow
      </p>
    </div>
  );
}
