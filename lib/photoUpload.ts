/** A photo that has been decoded, resized and re-encoded, so it is known to display. */
export type PreparedPhoto = { blob: Blob; previewUrl: string };

export class PhotoError extends Error {
  constructor(public reason: "type" | "unreadable") {
    super(reason);
  }
}

const MAX_SIDE = 1600;
const isHeic = (file: File) => /^image\/(heic|heif)/i.test(file.type) || /\.(heic|heif)$/i.test(file.name);

async function decode(blob: Blob) {
  return createImageBitmap(blob, { imageOrientation: "from-image" }).catch(() => null);
}

/**
 * Turns any phone photo into a JPEG of at most 1600 px. iPhone HEIC files are read by the
 * browser where it can (Safari) and converted on the device otherwise; the converter is
 * downloaded only then. Throws instead of returning a file that cannot be shown.
 */
export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  const heic = isHeic(file);
  if (!heic && !file.type.startsWith("image/")) throw new PhotoError("type");

  let bitmap = await decode(file);
  if (!bitmap && heic) {
    try {
      const { heicTo } = await import("heic-to");
      bitmap = await decode(await heicTo({ blob: file, type: "image/jpeg", quality: 0.9 }));
    } catch {
      bitmap = null;
    }
  }
  if (!bitmap || !bitmap.width || !bitmap.height) throw new PhotoError("unreadable");

  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
  if (!blob) throw new PhotoError("unreadable");
  return { blob, previewUrl: URL.createObjectURL(blob) };
}
