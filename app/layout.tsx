import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import "./features.css";
import "./atlas-design.css";
import "./atlas-surfaces.css";
import "./workspace.css";

export const metadata: Metadata = {
  title: "Finance Atlas",
  description: "A private workspace for your accounts, transactions and savings."
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content"
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
