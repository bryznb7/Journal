import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Dearo",
    short_name: "Dearo",
    description: "A private journal for daily entries, thoughts and a wishlist.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#f3f4f6",
    theme_color: "#f3f4f6",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
    ],
    shortcuts: [
      { name: "Write today", short_name: "Today", url: "/journal" },
      { name: "New thought", short_name: "Thought", url: "/thoughts/new" }
    ],
    screenshots: [
      { src: "/screenshots/home-wide.png", sizes: "1280x720", type: "image/png", form_factor: "wide", label: "Write a daily entry with a prompt" },
      { src: "/screenshots/home-narrow.png", sizes: "390x844", type: "image/png", form_factor: "narrow", label: "Write a daily entry with a prompt" }
    ]
  };
}
