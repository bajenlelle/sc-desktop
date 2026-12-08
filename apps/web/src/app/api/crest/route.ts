import { NextRequest, NextResponse } from "next/server";

// A league crest, passed through from the stats feed's image CDN so it can be
// drawn on a canvas: that CDN sends no CORS headers, and a cross-origin image
// without them taints the canvas, which then can't be exported (the players'
// Story cards, lib/story-card.ts). Only that one host, only images, small
// ones, cached for a day: never a general proxy.
const ALLOWED_HOST = "images.statsengine.playbyplay.api.geniussports.com";
const MAX_BYTES = 300_000;

export async function GET(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get("u") ?? "";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  if (url.protocol !== "https:" || url.hostname !== ALLOWED_HOST) {
    return new NextResponse(null, { status: 400 });
  }
  const upstream = await fetch(url, { signal: AbortSignal.timeout(8000), next: { revalidate: 86400 } }).catch(() => null);
  const type = upstream?.headers.get("content-type") ?? "";
  if (!upstream?.ok || !type.startsWith("image/")) return new NextResponse(null, { status: 502 });
  const body = await upstream.arrayBuffer();
  if (body.byteLength > MAX_BYTES) return new NextResponse(null, { status: 502 });
  return new NextResponse(body, {
    headers: { "Content-Type": type, "Cache-Control": "public, max-age=86400, immutable" },
  });
}
