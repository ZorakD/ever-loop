import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/mona-sans/wdth.css";
import "./globals.css";

export const metadata: Metadata = { title: "EverLoop Studio — Oiga esto & ZorakD", description: "Tu estudio creativo de agentes en vivo" };
export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#dfe5e8" }, { media: "(prefers-color-scheme: dark)", color: "#171412" }] };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
