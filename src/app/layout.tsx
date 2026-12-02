import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import localFont from "next/font/local";
import "./globals.css";

// Headings: Fraunces (variable weight + optical size), a warm editorial serif that suits the rug catalogue.
// Body stays Geist for dense, scannable working screens.
const fraunces = localFont({
  src: "./fonts/Fraunces-opsz.woff2",
  variable: "--font-fraunces",
  weight: "100 900",
  display: "swap",
});

export const metadata: Metadata = { title: "Rug & Kilim · Listings", description: "Batch doc to marketplace listings" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={`${GeistSans.variable} ${GeistMono.variable} ${fraunces.variable} font-sans`}>{children}</body>
    </html>
  );
}
