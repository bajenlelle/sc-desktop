"use client";

import QRCode from "react-qr-code";

/**
 * The picture on Get the app: a phone, its screen holding the code that
 * opens this very page, for a phone to scan from a computer's screen.
 */
export function StoreQr({ url, label }: { url: string; label: string }) {
  return (
    <div className="mb-8 flex justify-start">
      <div className="relative h-[300px] w-[150px] rounded-[34px] bg-[#111] p-[7px] shadow-[0_30px_60px_-30px_rgba(0,0,0,0.55)] ring-1 ring-black/10 dark:ring-white/15">
        <div className="relative flex h-full w-full flex-col items-center justify-center rounded-[27px] bg-white">
          {/* The island, so it reads as a phone at a glance. */}
          <span aria-hidden className="absolute top-2.5 h-[14px] w-[46px] rounded-full bg-[#111]" />
          <QRCode value={url} size={112} aria-label={label} />
          <span className="mt-3 font-[family-name:var(--font-display)] text-[15px] font-extrabold tracking-[-0.01em] text-[#111] [font-stretch:72%]">
            scoutable.
          </span>
        </div>
      </div>
    </div>
  );
}
