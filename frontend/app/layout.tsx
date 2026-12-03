import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import { AuthProvider } from "@/components/auth-provider";
import { PdfPreviewProvider } from "@/components/pdf-preview-provider";
import { ClientErrorConsole } from "@/components/client-error-console";

const flowDisplay = localFont({
  src: "../public/fonts/cormorant-garamond-500-italic.woff2",
  weight: "500",
  style: "italic",
  variable: "--font-flow",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Flow",
  description: "Local-first personal finance — statements to ledgers to P&L",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`dark ${flowDisplay.variable}`}
      data-theme="ledger"
      suppressHydrationWarning
    >
      <body className="h-screen overflow-hidden bg-background font-sans text-foreground antialiased">
        <ClientErrorConsole>
          <ThemeProvider>
            <AuthProvider>
              <PdfPreviewProvider>{children}</PdfPreviewProvider>
            </AuthProvider>
          </ThemeProvider>
        </ClientErrorConsole>
      </body>
    </html>
  );
}
