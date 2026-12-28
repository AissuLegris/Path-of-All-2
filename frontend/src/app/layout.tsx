import type { Metadata } from "next";
// LOCAL PATCH (Path of All 2): fonts are bundled in ./fonts (SIL OFL 1.1,
// see ./fonts/LICENCES.txt) instead of next/font/google, so the release build
// never depends on Google Fonts answering (it broke the GitHub Actions build).
import localFont from "next/font/local";
import "./globals.css";
import { I18nProvider } from "@/lib/i18n";

const cinzel = localFont({
  src: "./fonts/cinzel-latin.woff2",
  weight: "500 700",
  variable: "--font-cinzel",
  display: "swap",
});

const plusJakartaSans = localFont({
  src: "./fonts/plus-jakarta-sans-latin.woff2",
  weight: "400 700",
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = localFont({
  src: "./fonts/jetbrains-mono-latin.woff2",
  weight: "400 600",
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Path of Assistant — PoE 2 Build & Mechanics Workspace",
  description:
    "Local-first Path of Exile 2 build workspace with PoB2 & Mobalytics import, interactive passive tree, deterministic item DPS parser, and live wiki grounding.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`dark ${cinzel.variable} ${plusJakartaSans.variable} ${jetbrainsMono.variable}`}
    >
      <body className="bg-[#060506] font-sans text-[#eae3db] antialiased selection:bg-[#9a2c2c]/40 selection:text-[#f7ead9]">
        <I18nProvider>{children}</I18nProvider>
      </body>
    </html>
  );
}
