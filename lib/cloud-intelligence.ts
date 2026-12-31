import {checkedJson, cloudConfigured, cloudFetch, json} from "./cloud";

export type ReceiptOcrResult = {
  text: string;
  confidence: number | null;
  remainingFreeUnits?: number;
};

export type NaturalLanguageResult = {
  entities: {name: string; type: string; salience: number}[];
  organizations: string[];
  locations: string[];
  people: string[];
  prices: string[];
  suggestedMerchant: string;
  suggestedCity: string;
  suggestedPerson: string;
  remainingFreeUnits?: number;
};

async function encodeReceiptImageForUpload(file: File): Promise<{imageBase64: string; mimeType: string}> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return {imageBase64: btoa(binary), mimeType: file.type || "image/jpeg"};
  }
  const bitmap = await createImageBitmap(file);
  try {
    const maxEdge = 1600;
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height, 1));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable.");
    ctx.drawImage(bitmap, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.86);
    const base64 = dataUrl.split(",", 2)[1] || "";
    return {imageBase64: base64, mimeType: "image/jpeg"};
  } finally {
    bitmap.close();
  }
}

export async function ocrReceiptWithCloudVision(file: File, signal?: AbortSignal): Promise<ReceiptOcrResult> {
  if (!cloudConfigured) throw new Error("Cloud Vision requires a connected Cloud deployment.");
  const payload = await encodeReceiptImageForUpload(file);
  return checkedJson<ReceiptOcrResult>(
    await cloudFetch("/v1/ocr/receipt", json(payload, signal)),
  );
}

export function scrubForNaturalLanguage(raw: string): string {
  return raw
    .replace(/(?:https?:\/\/|www\.)\S+/gi, " ")
    .replace(/\b(?:otp|one[- ]time\s+(?:password|passcode)|upi\s+pin|cvv|mpin)\b[^.\n]{0,40}/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1500);
}

export async function analyzeTextWithCloudNl(rawText: string, signal?: AbortSignal): Promise<NaturalLanguageResult> {
  if (!cloudConfigured) throw new Error("Cloud Natural Language requires a connected Cloud deployment.");
  const text = scrubForNaturalLanguage(rawText);
  if (!text) throw new Error("No clean receipt text to analyze.");
  return checkedJson<NaturalLanguageResult>(
    await cloudFetch("/v1/nl/analyze", json({text}, signal)),
  );
}
