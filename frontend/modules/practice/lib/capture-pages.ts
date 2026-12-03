/** Rasterise an on-screen node into A4 preview pages. The default is portrait, which quotes use. */

import type { PreviewPage } from "@/modules/practice/pages/pdf-preview-modal";
import { planPageSlices, type KeepBox, type PageSlice } from "@/modules/practice/lib/page-breaks";

export type PaperOrientation = "portrait" | "landscape";

const A4_RATIO = 297 / 210;

function paperBox(orientation: PaperOrientation): { pageW: number; pageH: number; ratio: number } {
  if (orientation === "landscape") return { pageW: 841.89, pageH: 595.28, ratio: 210 / 297 };
  return { pageW: 595.28, pageH: 841.89, ratio: A4_RATIO };
}
const SCALE = 2;

function concatBytes(chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function ascii(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

const PAPER_TOKENS: Record<string, string> = {
  "--background": "0 0% 100%",
  "--card": "0 0% 100%",
  "--popover": "0 0% 100%",
  "--foreground": "222 47% 12%",
  "--card-foreground": "222 47% 12%",
  "--popover-foreground": "222 47% 12%",
  "--muted": "210 16% 94%",
  "--muted-foreground": "215 14% 38%",
  "--secondary": "210 16% 94%",
  "--secondary-foreground": "222 47% 12%",
  "--accent": "210 16% 94%",
  "--accent-foreground": "222 47% 12%",
  "--border": "214 16% 82%",
  "--input": "214 16% 82%",
  "--canvas-wash-a": "0",
  "--canvas-wash-b": "0",
  "--canvas-wash-c": "0",
};

function copyCssVariables(from: HTMLElement, to: HTMLElement) {
  const computed = getComputedStyle(from);
  for (let i = 0; i < computed.length; i++) {
    const prop = computed.item(i);
    if (prop && prop.startsWith("--")) {
      to.style.setProperty(prop, computed.getPropertyValue(prop));
    }
  }
}

function applyPaperSurface(el: HTMLElement) {
  copyCssVariables(document.documentElement, el);
  for (const [prop, value] of Object.entries(PAPER_TOKENS)) {
    el.style.setProperty(prop, value);
  }
  el.style.backgroundColor = "#ffffff";
  el.style.color = "hsl(var(--foreground))";
  el.style.colorScheme = "light";
}

function copyComputedStyle(from: HTMLElement, to: HTMLElement) {
  const computed = getComputedStyle(from);
  for (let i = 0; i < computed.length; i++) {
    const prop = computed.item(i);
    if (!prop) continue;
    to.style.setProperty(prop, computed.getPropertyValue(prop), computed.getPropertyPriority(prop));
  }
  to.removeAttribute("class");
}

function copyTree(from: Element, to: Element) {
  if (from instanceof HTMLElement && to instanceof HTMLElement) {
    copyComputedStyle(from, to);
  }
  const fromKids = Array.from(from.children);
  const toKids = Array.from(to.children);
  for (let i = 0; i < fromKids.length; i++) {
    if (toKids[i]) copyTree(fromKids[i], toKids[i]);
  }
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read image"));
    reader.readAsDataURL(blob);
  });
}

async function inlineImages(root: HTMLElement) {
  const imgs = Array.from(root.querySelectorAll("img"));
  await Promise.all(
    imgs.map(async (img) => {
      const src = img.getAttribute("src") || img.src;
      if (!src || src.startsWith("data:")) return;
      try {
        const res = await fetch(src);
        const blob = await res.blob();
        img.src = await blobToDataUrl(blob);
        img.removeAttribute("srcset");
      } catch {
        /* leave as-is; SVG capture may still work for same-origin blob URLs */
      }
    })
  );
}

function closeVoidTags(xml: string): string {
  return xml.replace(
    /<(img|br|hr|input|col|meta|link|area|base|embed|source|track|wbr)(\s[^>]*?)?>(?!<\/)/gi,
    (full, tag: string, attrs: string | undefined) => {
      if (/\/>\s*$/.test(full)) return full;
      return `<${tag}${attrs || ""} />`;
    }
  );
}

const MIN_KEEP = 8;
const MAX_KEEP = 110;

function boxOf(el: HTMLElement, rootTop: number, scale: number): { top: number; bottom: number } {
  const rect = el.getBoundingClientRect();
  return {
    top: (rect.top - rootTop) * scale,
    bottom: (rect.bottom - rootTop) * scale,
  };
}

function measureKeeps(root: HTMLElement, scale: number): {
  blocks: KeepBox[];
  header: { top: number; bottom: number } | null;
  regions: Array<{ top: number; bottom: number }>;
} {
  const rootTop = root.getBoundingClientRect().top;
  const regions = Array.from(root.querySelectorAll("[data-pdf-page]"))
    .filter((node): node is HTMLElement => node instanceof HTMLElement)
    .map((el) => boxOf(el, rootTop, scale))
    .filter((box) => box.bottom - box.top > 1)
    .sort((a, b) => a.top - b.top);

  const repeaters = Array.from(root.querySelectorAll("[data-pdf-repeat]")).filter(
    (node): node is HTMLElement => node instanceof HTMLElement
  );
  let header: { top: number; bottom: number } | null = null;
  if (repeaters.length > 0 && regions.length === 0) {
    const boxes = repeaters.map((el) => boxOf(el, rootTop, scale));
    const top = Math.min(...boxes.map((box) => box.top));
    const bottom = Math.max(...boxes.map((box) => box.bottom));
    if (bottom - top > 1) header = { top, bottom };
  }

  const capped = Array.from(root.querySelectorAll("*")).filter((node): node is HTMLElement => {
    if (!(node instanceof HTMLElement)) return false;
    const height = node.getBoundingClientRect().height;
    if (height < MIN_KEEP) return false;
    if (height <= MAX_KEEP) return true;
    // A long note with no inner elements stays in one piece until it is taller than a page.
    return node.childElementCount === 0 && height <= 700;
  });
  const rows = capped.filter((el) => !capped.some((other) => other !== el && other.contains(el)));
  const blocks = rows
    .map((el) => ({ ...boxOf(el, rootTop, scale), head: el.hasAttribute("data-pdf-head") }))
    .filter((block) => block.bottom - block.top > 1);

  return { blocks, header, regions };
}

async function elementToCanvas(el: HTMLElement): Promise<{
  canvas: HTMLCanvasElement;
  metrics: ReturnType<typeof measureKeeps>;
}> {
  await document.fonts.ready.catch(() => undefined);
  const width = Math.max(1, Math.ceil(el.scrollWidth || el.offsetWidth));
  const height = Math.max(1, Math.ceil(el.scrollHeight || el.offsetHeight));

  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = [
    "position:fixed",
    "left:-14000px",
    "top:0",
    `width:${width}px`,
    "background:#ffffff",
    "pointer-events:none",
    "z-index:-1",
  ].join(";");
  applyPaperSurface(host);

  const live = el.cloneNode(true) as HTMLElement;
  live.style.width = `${width}px`;
  live.style.maxWidth = "none";
  live.style.backgroundColor = "#ffffff";
  host.appendChild(live);
  document.body.appendChild(host);

  try {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const metrics = measureKeeps(live, SCALE);
    const captureHeight = Math.max(height, Math.ceil(live.scrollHeight || live.offsetHeight));
    const clone = live.cloneNode(true) as HTMLElement;
    copyCssVariables(host, clone);
    copyTree(live, clone);
    clone.style.width = `${width}px`;
    clone.style.height = `${captureHeight}px`;
    clone.style.maxWidth = "none";
    clone.style.maxHeight = "none";
    clone.style.position = "static";
    clone.style.transform = "none";
    clone.style.overflow = "visible";
    clone.style.backgroundColor = "#ffffff";
    clone.style.color = getComputedStyle(live).color;
    clone.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
    await inlineImages(clone);

    const serialized = closeVoidTags(new XMLSerializer().serializeToString(clone));
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${captureHeight}">` +
      `<rect width="100%" height="100%" fill="#ffffff" />` +
      `<foreignObject width="100%" height="100%">${serialized}</foreignObject></svg>`;
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

    const image = new Image();
    image.decoding = "sync";
    const loaded = new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Could not capture this report for print preview."));
    });
    image.src = url;
    await loaded;

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * SCALE));
    canvas.height = Math.max(1, Math.round(captureHeight * SCALE));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not capture this report for print preview.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { canvas, metrics };
  } finally {
    host.remove();
  }
}

function slicesForCapture(
  total: number,
  pageHeight: number,
  metrics: ReturnType<typeof measureKeeps>,
  pad: number
): PageSlice[] {
  if (metrics.regions.length === 0) {
    return planPageSlices({
      total,
      pageHeight,
      blocks: metrics.blocks,
      header: metrics.header,
      pad,
    });
  }
  const slices: PageSlice[] = [];
  for (const region of metrics.regions) {
    const height = region.bottom - region.top;
    if (height <= pageHeight + 2) {
      slices.push({ start: region.top, end: region.bottom, repeatHeader: false });
      continue;
    }
    const local = planPageSlices({
      total: height,
      pageHeight,
      blocks: metrics.blocks
        .filter((block) => block.bottom > region.top + 1 && block.top < region.bottom - 1)
        .map((block) => ({
          top: block.top - region.top,
          bottom: block.bottom - region.top,
          head: block.head,
        })),
      header: null,
      pad,
    });
    for (const slice of local) {
      slices.push({
        start: region.top + slice.start,
        end: region.top + slice.end,
        repeatHeader: false,
      });
    }
  }
  return slices.length > 0
    ? slices
    : planPageSlices({ total, pageHeight, blocks: metrics.blocks, header: metrics.header, pad });
}

function paintPage(
  source: HTMLCanvasElement,
  slice: PageSlice,
  pageHeight: number,
  pad: number,
  header: { top: number; bottom: number } | null
): HTMLCanvasElement {
  const page = document.createElement("canvas");
  page.width = source.width;
  page.height = pageHeight;
  const ctx = page.getContext("2d");
  if (!ctx) throw new Error("Could not paginate this report.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, page.width, page.height);
  let destY = pad;
  let room = pageHeight - pad * 2;
  if (slice.repeatHeader && header) {
    const headerH = Math.max(0, Math.min(header.bottom - header.top, room));
    if (headerH > 0) {
      ctx.drawImage(source, 0, header.top, source.width, headerH, 0, destY, source.width, headerH);
      destY += headerH;
      room -= headerH;
    }
  }
  const sliceH = Math.max(0, Math.min(slice.end - slice.start, room, source.height - slice.start));
  if (sliceH > 0) {
    ctx.drawImage(source, 0, slice.start, source.width, sliceH, 0, destY, source.width, sliceH);
  }
  return page;
}

function canvasToDataUrl(canvas: HTMLCanvasElement): Promise<string> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Could not capture this report for print preview."));
          return;
        }
        void blobToDataUrl(blob).then(resolve, reject);
      },
      "image/png",
      1
    );
  });
}

export async function captureElementToPages(
  el: HTMLElement,
  orientation: PaperOrientation = "portrait"
): Promise<PreviewPage[]> {
  const { canvas, metrics } = await elementToCanvas(el);
  const pageHeight = Math.max(1, Math.round(canvas.width * paperBox(orientation).ratio));
  const pad = Math.round(pageHeight * 0.028);
  const slices = slicesForCapture(canvas.height, pageHeight, metrics, pad);
  const pages: PreviewPage[] = [];
  for (let index = 0; index < slices.length; index += 1) {
    const slice = slices[index];
    const full = slice.end - slice.start >= pageHeight - 4;
    const page = paintPage(canvas, slice, pageHeight, full ? 0 : pad, full ? null : metrics.header);
    pages.push({ index, data_url: await canvasToDataUrl(page) });
  }
  return pages;
}

async function dataUrlToJpeg(dataUrl: string): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const image = new Image();
  const loaded = new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("Could not build the PDF."));
  });
  image.src = dataUrl;
  await loaded;
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth || image.width;
  canvas.height = image.naturalHeight || image.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not build the PDF.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Could not build the PDF."))),
      "image/jpeg",
      0.92
    );
  });
  return {
    bytes: new Uint8Array(await blob.arrayBuffer()),
    width: canvas.width,
    height: canvas.height,
  };
}

function pdfEscape(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export async function pagesToPdf(pages: PreviewPage[], title = "Document", orientation: PaperOrientation = "portrait"): Promise<Blob> {
  const jpegs = [];
  for (const page of pages) jpegs.push(await dataUrlToJpeg(page.data_url));
  if (jpegs.length === 0) throw new Error("Nothing to save as PDF.");

  const { pageW, pageH } = paperBox(orientation);
  const objects: Uint8Array[] = [];
  const offsets: number[] = [];

  const addObj = (body: Uint8Array) => {
    objects.push(body);
  };

  addObj(ascii("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"));

  const pageIds: number[] = [];
  for (let i = 0; i < jpegs.length; i++) {
    pageIds.push(3 + i * 3);
  }
  addObj(
    ascii(
      `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${jpegs.length} >>\nendobj\n`
    )
  );

  jpegs.forEach((img, i) => {
    const pageId = 3 + i * 3;
    const contentId = pageId + 1;
    const imageId = pageId + 2;
    const scale = Math.min(pageW / img.width, pageH / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    const x = (pageW - drawW) / 2;
    const y = (pageH - drawH) / 2;
    const content = `q ${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /Im0 Do Q`;
    addObj(
      ascii(
        `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
      )
    );
    addObj(
      ascii(
        `${contentId} 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`
      )
    );
    addObj(
      concatBytes([
        ascii(
          `${imageId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>\nstream\n`
        ),
        img.bytes,
        ascii("\nendstream\nendobj\n"),
      ])
    );
  });

  const infoId = 3 + jpegs.length * 3;
  addObj(
    ascii(
      `${infoId} 0 obj\n<< /Title (${pdfEscape(title)}) /Producer (Flow) >>\nendobj\n`
    )
  );

  const header = ascii("%PDF-1.4\n");
  let cursor = header.length;
  for (const obj of objects) {
    offsets.push(cursor);
    cursor += obj.length;
  }
  const xrefStart = cursor;
  const lines = [`xref\n0 ${objects.length + 1}\n`, "0000000000 65535 f \n"];
  for (const off of offsets) {
    lines.push(`${String(off).padStart(10, "0")} 00000 n \n`);
  }
  const xref = ascii(lines.join(""));
  const trailer = ascii(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  );
  return new Blob([concatBytes([header, ...objects, xref, trailer])], { type: "application/pdf" });
}
