import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { AppChrome } from "@/components/shell";

// Same typeface as the tender dashboard.
const sans = Geist({ subsets: ["latin"], variable: "--font-geist-sans" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });

export const metadata: Metadata = {
  title: "EXIM Dashboard",
  description: "Import and export records for Laser, GMD and Dailmer.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body className="antialiased">
        {/* Header and side menu live here, so they stay put while pages change. */}
        <AppChrome>{children}</AppChrome>
      </body>
    </html>
  );
}
