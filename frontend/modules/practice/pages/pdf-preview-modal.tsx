"use client";

import { useEffect, useRef, useState } from "react";
import { FileDown, Printer, Share2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isDesktopApp } from "@/lib/desktop";
import { practiceApi } from "@/modules/practice/lib/api";

export type PreviewPage = {
  index: number;
  data_url: string;
};

type Props = {
  open: boolean;
  title: string;
  pages: PreviewPage[];
  documentId?: number | null;
  documentIds?: number[] | null;
  /** Ready-made PDF when this preview is not a saved quote/invoice. */
  pdfBlob?: Blob | null;
  /** Cutting report only. Quotes stay portrait. Other PDFs follow the first page. */
  landscape?: boolean;
  /** Shown while the pages are still being prepared, or when that fails. */
  notice?: string | null;
  onClose: () => void;
};

function pdfFilename(title: string): string {
  const stem = title.replace(/[<>:"/\\|?*]+/g, " ").replace(/\s+/g, " ").trim() || "document";
  return `${stem}.pdf`;
}

function isPdfBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
}

async function saveBlobAsPdf(blob: Blob, filename: string) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (!isPdfBytes(bytes)) {
    throw new Error("The download was not a valid PDF. Try again.");
  }
  const pdf = new Blob([bytes], { type: "application/pdf" });
  const safeName = filename.toLowerCase().endsWith(".pdf") ? filename : `${filename}.pdf`;

  const w = window as Window & {
    showSaveFilePicker?: (opts: {
      suggestedName?: string;
      types?: { description: string; accept: Record<string, string[]> }[];
    }) => Promise<{
      createWritable: () => Promise<{
        write: (data: BufferSource | { type: "write"; data: BufferSource }) => Promise<void>;
        close: () => Promise<void>;
      }>;
    }>;
  };
  if (typeof w.showSaveFilePicker === "function") {
    try {
      const handle = await w.showSaveFilePicker({
        suggestedName: safeName,
        types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }],
      });
      const writable = await handle.createWritable();
      // Raw bytes only. Passing a Blob can stringify to "[object Blob]" and corrupt the file.
      await writable.write({ type: "write", data: bytes });
      await writable.close();
      return;
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
    }
  }

  const url = URL.createObjectURL(pdf);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = safeName;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

function waitForImages(doc: Document): Promise<void> {
  const imgs = Array.from(doc.images);
  if (imgs.length === 0) return Promise.resolve();
  return Promise.all(
    imgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete) {
            resolve();
            return;
          }
          img.onload = () => resolve();
          img.onerror = () => resolve();
        })
    )
  ).then(() => undefined);
}

export function PdfPreviewModal({
  open,
  title,
  pages,
  documentId,
  documentIds,
  pdfBlob,
  landscape = false,
  notice = null,
  onClose,
}: Props) {
  const [busy, setBusy] = useState<"save" | "print" | "share" | null>(null);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const [error, setError] = useState<string | null>(null);
  const printFrameRef = useRef<HTMLIFrameElement | null>(null);
  const printUrlRef = useRef<string | null>(null);
  const printGen = useRef(0);
  const batchKey = (documentIds || []).join(",");
  const canSave = Boolean(pdfBlob) || Boolean(documentId) || (documentIds != null && documentIds.length > 0);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || busy !== null) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose, busy]);

  useEffect(() => {
    printGen.current += 1;
    setBusy(null);
    setError(null);
  }, [open, documentId, batchKey]);

  useEffect(() => {
    return () => {
      // Keep a print iframe alive long enough for the OS dialog; drop it after.
      const frame = printFrameRef.current;
      const url = printUrlRef.current;
      printFrameRef.current = null;
      printUrlRef.current = null;
      if (!frame && !url) return;
      window.setTimeout(() => {
        frame?.remove();
        if (url) URL.revokeObjectURL(url);
      }, 120_000);
    };
  }, [open]);

  function discardPrintFrame(delayMs = 0) {
    const frame = printFrameRef.current;
    const url = printUrlRef.current;
    printFrameRef.current = null;
    printUrlRef.current = null;
    const go = () => {
      frame?.remove();
      if (url) URL.revokeObjectURL(url);
    };
    if (delayMs > 0) window.setTimeout(go, delayMs);
    else go();
  }

  function attachPrintFrame(iframe: HTMLIFrameElement, url?: string) {
    discardPrintFrame();
    printFrameRef.current = iframe;
    printUrlRef.current = url ?? null;
    document.body.appendChild(iframe);
  }

  /** Resolve once print() has been invoked. Do not wait forever for afterprint. */
  function invokePrint(win: Window | null): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        try {
          win?.removeEventListener("afterprint", onAfter);
        } catch {
          /* plugin windows can throw */
        }
        window.removeEventListener("afterprint", onAfter);
        resolve(ok);
      };
      const onAfter = () => finish(true);
      if (!win) {
        finish(false);
        return;
      }
      try {
        win.addEventListener("afterprint", onAfter);
        window.addEventListener("afterprint", onAfter);
        win.focus();
        win.print();
        // Chrome/Edge PDF iframes often never fire afterprint. Unfreeze the button.
        window.setTimeout(() => finish(true), 900);
      } catch {
        finish(false);
      }
    });
  }

  if (!open) return null;

  async function savePdf() {
    if (!canSave) {
      setError("Save this document first, then save the PDF.");
      return;
    }
    const gen = printGen.current;
    setBusy("save");
    try {
      setError(null);
      const blob =
        pdfBlob ||
        (documentIds && documentIds.length
          ? await practiceApi.documents.batchPdfBlob(documentIds)
          : await practiceApi.documents.pdfBlob(documentId as number));
      await saveBlobAsPdf(blob, pdfFilename(title));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not save PDF");
    } finally {
      if (printGen.current === gen) setBusy(null);
    }
  }

  function printPdfBlob(blob: Blob): Promise<boolean> {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(blob);
      const iframe = document.createElement("iframe");
      iframe.setAttribute("aria-hidden", "true");
      iframe.title = "Print PDF";
      iframe.style.cssText =
        "position:fixed;left:-12000px;top:0;width:210mm;height:297mm;border:0;";
      let opened = false;
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        // Leave the iframe in place so the print dialog is not torn down.
        if (!ok) discardPrintFrame();
        else discardPrintFrame(120_000);
        resolve(ok);
      };
      iframe.onload = () => {
        const win = iframe.contentWindow;
        if (!win) {
          finish(false);
          return;
        }
        window.setTimeout(() => {
          opened = true;
          void invokePrint(win).then(finish);
        }, 350);
      };
      iframe.onerror = () => finish(false);
      window.setTimeout(() => {
        if (!opened) finish(false);
      }, 8000);
      attachPrintFrame(iframe, url);
      iframe.src = url;
    });
  }

  async function printPngPages() {
    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    iframe.title = "Print";
    iframe.style.cssText = landscape
      ? "position:fixed;left:-12000px;top:0;width:297mm;height:210mm;border:0;"
      : "position:fixed;left:-12000px;top:0;width:210mm;height:297mm;border:0;";
    attachPrintFrame(iframe);
    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    if (!doc || !win) {
      throw new Error("Could not open the print dialog.");
    }
    const titleSafe = title.replace(/</g, "");
    const imgs = pages.map((p) => `<img src="${p.data_url}" alt="" />`).join("");
    const pageRule = landscape ? "A4 landscape" : "A4";
    const imgWidth = landscape ? "297mm" : "210mm";
    const imgHeight = landscape ? "210mm" : "297mm";
    doc.open();
    doc.write(`<!DOCTYPE html><html><head><meta charset="utf-8" /><title>${titleSafe}</title>
      <style>
        @page { size: ${pageRule}; margin: 0; }
        html, body { margin: 0; padding: 0; background: #fff; }
        img {
          display: block; width: ${imgWidth}; height: ${imgHeight}; max-width: 100%;
          object-fit: contain; object-position: top center;
          break-after: page; page-break-after: always;
          break-inside: avoid; page-break-inside: avoid;
          -webkit-print-color-adjust: exact; print-color-adjust: exact;
        }
        img:last-child { break-after: auto; page-break-after: auto; }
      </style></head><body>${imgs}</body></html>`);
    doc.close();
    await waitForImages(doc);
    await new Promise((r) => window.setTimeout(r, 80));
    const ok = await invokePrint(win);
    if (ok) discardPrintFrame(120_000);
    else discardPrintFrame();
    return ok;
  }

  async function printPages() {
    const gen = ++printGen.current;
    setBusy("print");
    try {
      setError(null);
      // Print the on-screen pages first — PDF-in-iframe print often never fires
      // afterprint in Chrome/Edge and used to leave this button stuck on Printing…
      let printed = await printPngPages();
      if (!printed && !isDesktopApp()) {
        if (printGen.current !== gen) return;
        const blob =
          pdfBlob ||
          (documentIds && documentIds.length
            ? await practiceApi.documents.batchPdfBlob(documentIds)
            : documentId
              ? await practiceApi.documents.pdfBlob(documentId)
              : null);
        if (blob) {
          if (printGen.current !== gen) return;
          printed = await printPdfBlob(blob);
        }
      }
      if (!printed && printGen.current === gen) {
        setError("Could not open the print dialog. Try Save PDF and print from there.");
      }
    } catch (e: unknown) {
      discardPrintFrame();
      if (printGen.current === gen) {
        setError(e instanceof Error ? e.message : "Could not print");
      }
    } finally {
      if (printGen.current === gen) setBusy(null);
    }
  }

  async function sharePdf() {
    if (!pdfBlob || !navigator.share) return;
    setBusy("share");
    setError(null);
    try {
      const file = new File([pdfBlob], pdfFilename(title), { type: "application/pdf" });
      const payload = { files: [file], title };
      if (navigator.canShare && !navigator.canShare(payload)) {
        await navigator.share({ title });
      } else {
        await navigator.share(payload);
      }
    } catch (e: unknown) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setError(e instanceof Error ? e.message : "Could not share this PDF");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-6">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onMouseDown={onClose} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        className={`relative z-10 flex h-[92vh] w-full flex-col overflow-hidden rounded-2xl border-2 border-[hsl(var(--neon-lime)/0.45)] bg-[#525659] shadow-lg ${landscape ? "max-w-[1200px]" : "max-w-5xl"}`}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-black/30 bg-card px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold">{title}</h2>
            <p className="text-xs text-muted-foreground">
              {pages.length} {pages.length === 1 ? "page" : "pages"} · Print these pages, or save the PDF
            </p>
            {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {canShare && pdfBlob ? (
              <Button type="button" size="sm" variant="outline" onClick={() => void sharePdf()} disabled={busy !== null}>
                <Share2 className="mr-1 h-3.5 w-3.5" />
                {busy === "share" ? "Sharing…" : "Share"}
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void savePdf()}
              disabled={busy !== null || !canSave}
            >
              <FileDown className="mr-1 h-3.5 w-3.5" />
              {busy === "save" ? "Saving…" : "Save PDF"}
            </Button>
            <Button type="button" size="sm" onClick={() => void printPages()} disabled={busy !== null || pages.length === 0}>
              <Printer className="mr-1 h-3.5 w-3.5" />
              {busy === "print" ? "Printing…" : "Print"}
            </Button>
            <Button type="button" size="icon" variant="ghost" onClick={onClose} aria-label="Close">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {pages.length === 0 ? (
            <p className="py-16 text-center text-sm text-white/90">{notice || "No pages to show."}</p>
          ) : (
            <div className={`mx-auto flex w-full flex-col gap-4 ${landscape ? "max-w-[297mm]" : "max-w-[210mm]"}`}>
              {pages.map((page) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={page.index}
                  src={page.data_url}
                  alt={`${title} page ${page.index + 1}`}
                  className="w-full bg-white shadow-md"
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
