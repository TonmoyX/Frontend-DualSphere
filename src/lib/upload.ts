"use client";

import { post } from "./api";

type Purpose = "post" | "avatar" | "cover" | "message" | "story" | "community" | "ad" | "group" | "ai";
type VariantName = "md" | "sd" | "poster";

interface Target {
  uploadUrl: string;
  method: "PUT";
  headers: Record<string, string>;
}

interface Presign extends Target {
  mediaId: string;
  publicUrl: string;
  storage: "r2" | "local";
  variants?: Partial<Record<VariantName, Target & { publicUrl: string }>>;
}

export interface UploadedMedia {
  id: string;
  url: string;
  kind: "image" | "video" | "audio";
  mime: string;
  w?: number;
  h?: number;
  dur?: number;
  md?: string;
  sd?: string;
  poster?: string;
}

/** What gets uploaded: the (re-encoded) main file plus smaller copies for feeds and slow networks. */
interface Prepared {
  file: File;
  meta?: { w?: number; h?: number; dur?: number };
  variants: { name: VariantName; file: Blob }[];
}

// ── Photos ──────────────────────────────────────────────────────────────────
// Every photo is re-encoded (never uploaded as picked): this strips EXIF (GPS location, device serials) that could
// de-anonymise an anonymous poster, and WebP is ~30% smaller than JPEG at the same quality.

/** Largest side of the main file, per use. Profile/group pictures never show bigger than this. */
const MAX_SIDE: Record<Purpose, number> = {
  post: 2048, message: 2048, story: 2048, ad: 2048, cover: 2048, community: 2048, avatar: 1080, group: 1080,
  ai: 1600, // pictures for the AI: plenty for it to read text in them, small enough to send quickly
};
/** Feed-size copy: what the feed shows; the main file is loaded only when the photo is opened. */
const MD_SIDE = 1080;
const WITH_COPIES: Purpose[] = ["post", "message", "story"];

type Encoded = { blob: Blob; type: string; w: number; h: number };

async function encodeImage(src: ImageBitmap, maxSide: number, quality: number, keepAlpha: boolean): Promise<Encoded | null> {
  const scale = Math.min(1, maxSide / Math.max(src.width, src.height));
  const w = Math.max(1, Math.round(src.width * scale));
  const h = Math.max(1, Math.round(src.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, w, h);
  const toBlob = (type: string, q?: number) => new Promise<Blob | null>((res) => canvas.toBlob(res, type, q));
  // Browsers that can't write WebP silently return PNG — check the result's type
  const webp = await toBlob("image/webp", quality);
  if (webp?.type === "image/webp") return { blob: webp, type: "image/webp", w, h };
  if (keepAlpha) {
    const png = await toBlob("image/png");
    return png ? { blob: png, type: "image/png", w, h } : null;
  }
  const jpg = await toBlob("image/jpeg", quality + 0.03);
  return jpg ? { blob: jpg, type: "image/jpeg", w, h } : null;
}

const EXT: Record<string, string> = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png", "video/mp4": "mp4" };
const rename = (name: string, type: string) => `${name.replace(/\.\w+$/, "") || "file"}.${EXT[type] ?? "bin"}`;

async function prepareImage(file: File, purpose: Purpose): Promise<Prepared> {
  // GIFs keep their animation; AVIF is already small
  if (file.type === "image/gif" || file.type === "image/avif") return { file, variants: [] };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return { file, variants: [] }; // can't decode here (server still checks the type)
  }
  try {
    const keepAlpha = file.type === "image/png";
    const main = await encodeImage(bitmap, MAX_SIDE[purpose], 0.82, keepAlpha);
    if (!main) return { file, variants: [] };
    const out: Prepared = {
      file: new File([main.blob], rename(file.name, main.type), { type: main.type }),
      meta: { w: main.w, h: main.h },
      variants: [],
    };
    if (WITH_COPIES.includes(purpose) && Math.max(main.w, main.h) > MD_SIDE * 1.15) {
      const md = await encodeImage(bitmap, MD_SIDE, 0.78, false);
      if (md && (md.type === "image/webp" || md.type === "image/jpeg") && md.blob.size < main.blob.size) {
        out.variants.push({ name: "md", file: md.blob });
      }
    }
    return out;
  } finally {
    bitmap.close();
  }
}

// ── Videos ──────────────────────────────────────────────────────────────────
// Re-encoded on this device with WebCodecs (no server cost): 720p H.264 main file, a 360p copy for slow networks /
// data saver, and a still frame shown while the video loads. Browsers without WebCodecs upload the original.

const HD = { short: 720, bitrate: 1_600_000, audio: 96_000 };
const SD = { short: 360, bitrate: 450_000, audio: 64_000 };

function fitShortSide(w: number, h: number, short: number) {
  const scale = Math.min(1, short / Math.min(w, h));
  const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2);
  return { width: even(w), height: even(h) };
}

async function transcode(
  mb: typeof import("mediabunny"),
  src: Blob,
  size: { width: number; height: number },
  q: typeof HD,
  audioCodec: "aac" | "opus" | null,
  onProgress?: (p: number) => void,
) {
  const input = new mb.Input({ source: new mb.BlobSource(src), formats: mb.ALL_FORMATS });
  try {
    const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }), target: new mb.BufferTarget() });
    const conversion = await mb.Conversion.init({
      input,
      output,
      tracks: "primary",
      video: { codec: "avc", width: size.width, height: size.height, fit: "fill", quality: new mb.Quality({ bitrate: q.bitrate }), forceTranscode: true },
      audio: audioCodec ? { codec: audioCodec, quality: new mb.Quality({ bitrate: q.audio }), forceTranscode: true } : { discard: true },
      tags: {}, // drop the source's metadata (location, device)
      showWarnings: false,
    });
    if (!conversion.isValid) return null;
    if (onProgress) conversion.onProgress = (p) => onProgress(p);
    await conversion.execute();
    const buf = output.target.buffer;
    return buf ? new Blob([buf], { type: "video/mp4" }) : null;
  } finally {
    input.dispose();
  }
}

async function posterFrom(mb: typeof import("mediabunny"), src: Blob, size: { width: number; height: number }, at: number) {
  const input = new mb.Input({ source: new mb.BlobSource(src), formats: mb.ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return null;
    const sink = new mb.CanvasSink(track, { width: size.width, height: size.height, fit: "fill", poolSize: 1 });
    const frame = await sink.getCanvas(at);
    if (!frame) return null;
    const c = frame.canvas;
    const blob = "convertToBlob" in c
      ? await c.convertToBlob({ type: "image/webp", quality: 0.75 })
      : await new Promise<Blob | null>((res) => (c as HTMLCanvasElement).toBlob(res, "image/webp", 0.75));
    if (!blob) return null;
    if (blob.type === "image/webp") return blob;
    // No WebP writer (older Safari) → JPEG
    const jc = document.createElement("canvas");
    jc.width = c.width;
    jc.height = c.height;
    jc.getContext("2d")!.drawImage(c as CanvasImageSource, 0, 0);
    return await new Promise<Blob | null>((res) => jc.toBlob(res, "image/jpeg", 0.8));
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}

async function prepareVideo(file: File, purpose: Purpose, onProgress?: (p: number) => void): Promise<Prepared> {
  const original: Prepared = { file, variants: [] };
  if (typeof window === "undefined" || typeof VideoEncoder === "undefined" || typeof VideoDecoder === "undefined") return original;
  try {
    const mb = await import("mediabunny");
    const probe = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
    let w = 0, h = 0, dur = 0, hasAudio = false;
    try {
      const track = await probe.getPrimaryVideoTrack();
      if (!track) return original;
      w = track.displayWidth;
      h = track.displayHeight;
      dur = await probe.computeDuration();
      hasAudio = !!(await probe.getPrimaryAudioTrack());
    } finally {
      probe.dispose();
    }
    if (!w || !h) return original;

    const hdSize = fitShortSide(w, h, HD.short);
    const sdSize = fitShortSide(w, h, SD.short);
    if (!(await mb.canEncodeVideo("avc", { ...hdSize, bitrate: HD.bitrate }))) return original;
    const audioCodec = !hasAudio ? null
      : (await mb.canEncodeAudio("aac", { bitrate: HD.audio })) ? "aac"
      : (await mb.canEncodeAudio("opus", { bitrate: HD.audio })) ? "opus" : null;
    if (hasAudio && !audioCodec) return original; // never upload a silent copy of a video with sound

    const hd = await transcode(mb, file, hdSize, HD, audioCodec, (p) => onProgress?.(p * 0.75));
    if (!hd) return original;
    // Keep the original if it's somehow smaller (already a small 720p file) — still fine to play everywhere
    const main = hd.size < file.size ? new File([hd], rename(file.name, "video/mp4"), { type: "video/mp4" }) : file;

    const variants: Prepared["variants"] = [];
    const wantSd = purpose !== "ad" && Math.min(hdSize.width, hdSize.height) > SD.short;
    if (wantSd) {
      // From the 720p file: much less to decode than the original
      const sd = await transcode(mb, hd, sdSize, SD, audioCodec, (p) => onProgress?.(0.75 + p * 0.2)).catch(() => null);
      if (sd && sd.size < main.size) variants.push({ name: "sd", file: sd });
    }
    const poster = await posterFrom(mb, hd, hdSize, Math.min(0.5, dur / 2));
    if (poster) variants.push({ name: "poster", file: poster });
    onProgress?.(1);
    const size = main === file ? { width: w, height: h } : hdSize;
    return { file: main, meta: { w: size.width, h: size.height, dur: Math.round(dur * 10) / 10 }, variants };
  } catch {
    return original; // any encoder trouble → the original still uploads
  }
}

// ── Size check before optimising ────────────────────────────────────────────
// Photos and (with WebCodecs) videos shrink a lot on this device, so the picked file may be bigger than the upload
// limit; the server still checks the optimised file. These ceilings only keep the device from choking.
const RAW_IMAGE_MB = 60;
const RAW_VIDEO_MB = 2048;

/** null if the picked file can be tried, else the message to show. */
export function pickedFileError(file: File, limits: { maxImageMb: number; maxVideoMb: number }): string | null {
  const video = file.type.startsWith("video/");
  const shrinks = video
    ? typeof VideoEncoder !== "undefined"
    : !["image/gif", "image/avif"].includes(file.type);
  const limit = video ? limits.maxVideoMb : limits.maxImageMb;
  const max = shrinks ? Math.max(limit, video ? RAW_VIDEO_MB : RAW_IMAGE_MB) : limit;
  return file.size > max * 1024 * 1024 ? `${file.name} is over ${max >= 1024 ? `${max / 1024} GB` : `${max} MB`}` : null;
}

// ── Upload ──────────────────────────────────────────────────────────────────

function put(t: Target, body: Blob, onProgress?: (loaded: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", t.uploadUrl);
    Object.entries(t.headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(uploadError(xhr))));
    xhr.onerror = () => reject(new Error("Upload failed — check your connection (or R2 CORS settings)"));
    xhr.send(body);
  });
}

/**
 * Optimise on this device, then upload directly to storage: presign → PUT (Cloudflare R2 or local) → confirm.
 * Progress: video encoding counts as the first 40%, the upload as the rest.
 */
export async function uploadMedia(input: File, purpose: Purpose = "post", onProgress?: (pct: number) => void): Promise<UploadedMedia> {
  // MediaRecorder types look like "audio/webm;codecs=opus" — the server wants the bare type
  const bare = input.type.split(";")[0];
  const raw = bare === input.type ? input : new File([input], input.name, { type: bare });

  const isVideo = bare.startsWith("video/");
  const encodeShare = isVideo ? 40 : 0;
  const prepared = bare.startsWith("image/") ? await prepareImage(raw, purpose)
    : isVideo ? await prepareVideo(raw, purpose, (p) => onProgress?.(Math.round(p * encodeShare)))
    : { file: raw, variants: [] } as Prepared;
  const { file } = prepared;

  const p = await post<Presign>("/media/presign", {
    filename: file.name, contentType: file.type, size: file.size, purpose,
    ...(prepared.meta ? { meta: prepared.meta } : {}),
    ...(prepared.variants.length ? { variants: prepared.variants.map((v) => ({ name: v.name, contentType: v.file.type, size: v.file.size })) } : {}),
  });

  const total = file.size + prepared.variants.reduce((n, v) => n + v.file.size, 0);
  let done = 0;
  const report = (loaded: number) => onProgress?.(encodeShare + Math.round(((done + loaded) / total) * (100 - encodeShare)));

  await put(p, file, report);
  done += file.size;
  // A copy that fails to upload is dropped by the server; the main file still works
  for (const v of prepared.variants) {
    const t = p.variants?.[v.name];
    if (t) await put(t, v.file, report).catch(() => {});
    done += v.file.size;
  }

  const { media } = await post<{ media: UploadedMedia }>(`/media/${p.mediaId}/complete`);
  return media;
}

function uploadError(xhr: XMLHttpRequest) {
  try {
    return JSON.parse(xhr.responseText)?.error?.message ?? `Upload failed (${xhr.status})`;
  } catch {
    return `Upload failed (${xhr.status})`;
  }
}
