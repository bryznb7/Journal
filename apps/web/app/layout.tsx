import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata } from "next";
import localFont from "next/font/local";
import Script from "next/script";
import type { ReactNode } from "react";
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

export const metadata: Metadata = { title: "Daybook" };
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" data-theme="system" data-accent="green" suppressHydrationWarning>
      <body className={`${newsreader.variable} ${jakarta.variable}`}>
        <Script src="/theme-bootstrap.js" strategy="beforeInteractive" />
        <ClerkProvider
          publishableKey={process.env.CLERK_PUBLISHABLE_KEY}
          signInUrl="/sign-in"
          signUpUrl="/sign-up"
          appearance={{ variables: { colorPrimary: "var(--daybook-clerk-primary)", colorForeground: "var(--text)", colorBackground: "var(--surface)", fontFamily: "var(--ui)" } }}
        >{children}</ClerkProvider>
      </body>
    </html>
  );
}
