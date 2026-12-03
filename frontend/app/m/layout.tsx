import type { Metadata, Viewport } from "next";
import { MobileFrame } from "@/modules/mobile/frame";

export const metadata: Metadata = {
  title: "Flow",
  applicationName: "Flow",
  appleWebApp: { capable: true, title: "Flow", statusBarStyle: "black-translucent" },
  manifest: "/mobile.webmanifest",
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
