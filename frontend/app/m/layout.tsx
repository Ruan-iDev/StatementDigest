import type { Metadata, Viewport } from "next";
import { MobileFrame } from "@/modules/mobile/frame";

export const metadata: Metadata = {
  title: "Flow",
  applicationName: "Flow",
  appleWebApp: { capable: true, title: "Flow", statusBarStyle: "black-translucent" },
  manifest: "/mobile.webmanifest",
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#171614",
};

export default function MobileLayout({ children }: { children: React.ReactNode }) {
  return <MobileFrame>{children}</MobileFrame>;
}
