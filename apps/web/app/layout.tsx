import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import Script from "next/script";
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

export const metadata: Metadata = { title: "Daybook", appleWebApp: { capable: true, title: "Daybook" } };
// Follows the OS colour scheme, not the in-app Appearance choice: a manifest and meta tag cannot read localStorage.
export const viewport: Viewport = {
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f5f0" },
    { media: "(prefers-color-scheme: dark)", color: "#161616" }
  ]
};
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" data-theme="system" suppressHydrationWarning>
      <body className={`${newsreader.variable} ${jakarta.variable}`}>
        <Script src="/theme-bootstrap.js" strategy="beforeInteractive" />
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
