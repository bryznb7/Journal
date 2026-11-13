import type { MetadataRoute } from "next";

// public/sw.js serves only an offline page; nothing private or app code is cached.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Daybook",
    short_name: "Daybook",
    description: "A private journal for daily entries, thoughts and a wishlist.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#f7f5f0",
    theme_color: "#f7f5f0",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
    ],
    // Long-press the icon on Android, or use the jump list on Windows. /journal opens today's entry.
    shortcuts: [
      { name: "Write today", short_name: "Today", url: "/journal" },
      { name: "New thought", short_name: "Thought", url: "/thoughts/new" }
    ],
    // Shown in Chrome's richer install dialog; they are the public landing page, which needs no sign-in.
    screenshots: [
      { src: "/screenshots/home-wide.png", sizes: "1280x720", type: "image/png", form_factor: "wide", label: "Write a daily entry with a prompt" },
      { src: "/screenshots/home-narrow.png", sizes: "390x844", type: "image/png", form_factor: "narrow", label: "Write a daily entry with a prompt" }
    ]
  };
}
