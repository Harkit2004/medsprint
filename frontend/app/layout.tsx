import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "LGMD Just Dance Simulation",
  description: "Calibration + safe movement game loop",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
