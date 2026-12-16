import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { ServiceWorker } from "../components/service-worker";
import { ThemeBootstrap } from "../components/theme-bootstrap";
import "./globals.css";

const literata = localFont({
  src: "../public/fonts/Literata-Variable.woff2",
  variable: "--font-literata",
  weight: "400 700"
});

const figtree = localFont({
  src: "../public/fonts/Figtree-Variable.woff2",
  variable: "--font-figtree",
  weight: "400 800"
});

export const metadata: Metadata = { title: "Nowment", appleWebApp: { capable: true, title: "Nowment" } };
export const viewport: Viewport = {
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f3f4f6" },
    { media: "(prefers-color-scheme: dark)", color: "#121417" }
  ]
};
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" data-theme="system" suppressHydrationWarning>
      <head>
        <ThemeBootstrap nonce={nonce} />
      </head>
      <body className={`${literata.variable} ${figtree.variable}`}>
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
