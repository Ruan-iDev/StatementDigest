/** Enlarge a board or slab picture in the browser so the optimizer sheet stays clear. */

const MIN_EDGE = 2400;
const MAX_EDGE = 4096;
const MAX_BYTES = 8 * 1024 * 1024;

function loadImage(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") {
    return createImageBitmap(file).catch(() => loadElement(file));
  }
  return loadElement(file);
}

function loadElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That picture could not be read"));
    };
    image.src = url;
  });
}

function pixelSize(image: ImageBitmap | HTMLImageElement): { width: number; height: number } {
  if (image instanceof HTMLImageElement) return { width: image.naturalWidth, height: image.naturalHeight };
  return { width: image.width, height: image.height };
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not prepare the picture"))), "image/jpeg", quality);
  });
}

export async function upscaleProductImage(file: File): Promise<Blob> {
  if (file.size > 20 * 1024 * 1024) throw new Error("Picture must be 20 MB or smaller");
  const image = await loadImage(file);
  try {
    const source = pixelSize(image);
    if (!(source.width > 0) || !(source.height > 0)) throw new Error("That picture could not be read");
    const long = Math.max(source.width, source.height);
    const scale = long < MIN_EDGE ? MIN_EDGE / long : Math.min(1, MAX_EDGE / long);
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not prepare the picture");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, 0, 0, width, height);
    let quality = 0.92;
    let blob = await toBlob(canvas, quality);
    while (blob.size > MAX_BYTES && quality > 0.55) {
      quality = Math.round((quality - 0.12) * 100) / 100;
      blob = await toBlob(canvas, quality);
    }
    if (blob.size > MAX_BYTES) throw new Error("Picture is still too large after preparing it");
    return blob;
  } finally {
    if ("close" in image && typeof image.close === "function") image.close();
  }
}
