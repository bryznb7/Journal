import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { ServiceWorker } from "../components/service-worker";
import "./globals.css";

const newsreader = localFont({
  src: "../public/fonts/Newsreader-Variable.ttf",
  variable: "--font-newsreader",
  weight: "400 600"
});

const jakarta = localFont({
  src: "../public/fonts/PlusJakartaSans-Variable.ttf",
  variable: "--font-jakarta",
  weight: "400 700"
});

export const metadata: Metadata = { title: "Dearo", appleWebApp: { capable: true, title: "Dearo" } };
// Follows the OS colour scheme, not the in-app Appearance choice: a manifest and meta tag cannot read localStorage.
export const viewport: Viewport = {
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f5f0" },
    { media: "(prefers-color-scheme: dark)", color: "#161616" }
  ]
};
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" data-theme="system" suppressHydrationWarning>
      <head>
        {/* eslint-disable-next-line @next/next/no-sync-scripts -- must block: it sets the theme before first paint */}
        <script src="/theme-bootstrap.js" nonce={nonce} />
      </head>
      <body className={`${newsreader.variable} ${jakarta.variable}`}>
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
