import Image from "next/image";
import Link from "next/link";
import { cn } from "@/lib/utils";

export function EverstratLogo({ className }: { className?: string }) {
  return (
    <Link
      href="/"
      aria-label="Everstrat home"
      className={cn(
        "group flex w-fit shrink-0 cursor-pointer items-center gap-[2.5px] rounded-sm whitespace-nowrap text-[14px] leading-none font-bold tracking-[-0.025em] text-foreground [font-family:Arial,Helvetica,sans-serif] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring",
        className,
      )}
    >
      <span aria-hidden="true">EVER</span>
      <Image
        src="/logo.svg"
        alt=""
        width={27}
        height={29}
        loading="eager"
        sizes="27px"
        className="h-[29px] w-[27px] shrink-0 [filter:var(--monochrome-logo-filter)] motion-safe:group-hover:animate-[spin_3s_linear_infinite]"
      />
      <span aria-hidden="true">STRAT</span>
    </Link>
  );
}
