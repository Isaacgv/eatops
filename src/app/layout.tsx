import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "EatOps",
  description: "You just want dinner. Unfortunately, 12 departments have to approve it.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
