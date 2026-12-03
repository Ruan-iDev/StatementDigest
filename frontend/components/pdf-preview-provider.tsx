"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { PdfPreviewModal, type PreviewPage } from "@/modules/practice/pages/pdf-preview-modal";

type PdfPreviewContextValue = {
  openPdf: (blob: Blob, title: string) => Promise<void>;
};

const PdfPreviewContext = createContext<PdfPreviewContextValue | null>(null);

export function usePdfPreview(): PdfPreviewContextValue {
  const ctx = useContext(PdfPreviewContext);
  if (!ctx) throw new Error("usePdfPreview must be used within PdfPreviewProvider");
  return ctx;
}

/** One in-app page preview for every print and Export PDF button. */
export function PdfPreviewProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("PDF");
  const [pages, setPages] = useState<PreviewPage[]>([]);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [landscape, setLandscape] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const gen = useRef(0);

  const openPdf = useCallback(async (blob: Blob, nextTitle: string) => {
    const mine = ++gen.current;
    setTitle(nextTitle.trim() || "PDF");
    setPdfBlob(blob);
    setPages([]);
    setLandscape(false);
    setNotice("Opening the pages…");
    setOpen(true);
    try {
      const preview = await api.pdfPreview(blob);
      if (gen.current !== mine) return;
      setPages(preview.pages);
      setLandscape(preview.landscape);
      setNotice(preview.pages.length ? null : "No pages to show.");
    } catch (e: unknown) {
      if (gen.current !== mine) return;
      setPages([]);
      setNotice(e instanceof Error ? e.message : "Could not open this PDF");
    }
  }, []);

  const close = useCallback(() => {
    gen.current += 1;
    setOpen(false);
  }, []);

  const value = useMemo(() => ({ openPdf }), [openPdf]);

  return (
    <PdfPreviewContext.Provider value={value}>
      {children}
      <PdfPreviewModal
        open={open}
        title={title}
        pages={pages}
        pdfBlob={pdfBlob}
        landscape={landscape}
        notice={notice}
        onClose={close}
      />
    </PdfPreviewContext.Provider>
  );
}
