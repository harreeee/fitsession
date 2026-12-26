import type { Html5Qrcode } from "html5-qrcode";

/**
 * One camera setup for every QR screen, chosen so the preview stays smooth on phones.
 * Decoding shares the main thread with the page, so it only looks for QR codes (the library
 * otherwise tries every barcode format on each frame) and skips the second, mirrored pass:
 * camera frames are never mirrored, only their preview can be.
 */
export async function createQrReader(elementId: string) {
  const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import("html5-qrcode");
  return new Html5Qrcode(elementId, { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE], useBarCodeDetectorIfSupported: true, verbose: false });
}

type Box = { width: number; height: number };

/** `deviceId` picks one camera; without it the rear one is used. */
export function startQrReader(reader: Html5Qrcode, qrbox: Box | ((w: number, h: number) => Box), onCode: (text: string) => void, deviceId?: string) {
  const camera: MediaTrackConstraints = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: "environment" };
  return reader.start(
    deviceId || { facingMode: "environment" },
    {
      fps: 10,
      qrbox,
      disableFlip: true,
      // 4:3 like the frame on screen, so the box stays centred. All "ideal": older cameras still open.
      videoConstraints: { ...camera, width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 30 } },
    },
    onCode,
    () => {},
  );
}
