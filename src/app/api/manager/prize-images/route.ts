import { randomUUID } from "node:crypto";
import { mutation, problem } from "@/lib/auth/http";
import { requireManager } from "@/lib/auth/server";

const maxBytes = 2 * 1024 * 1024;

function imageType(bytes: Buffer) {
  if (bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return { extension: "png", mime: "image/png" };
  if (bytes.subarray(0, 3).toString("hex") === "ffd8ff") return { extension: "jpg", mime: "image/jpeg" };
  if (bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP") {
    return { extension: "webp", mime: "image/webp" };
  }
  return null;
}

export function POST(request: Request) {
  return mutation(request, async () => {
    const { client } = await requireManager();
    // Read only a bounded raw image, without buffering multipart form data.
    const reader = request.body?.getReader();
    if (!reader) problem(400, "invalid_image");
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        problem(413, "image_too_large");
      }
      chunks.push(value);
    }
    const bytes = Buffer.concat(chunks, size);
    const type = imageType(bytes);
    if (!type || request.headers.get("content-type") !== type.mime) problem(400, "invalid_image");
    const path = `scr04/${randomUUID()}.${type.extension}`;
    const bucket = client.storage.from("prize-images");
    const { error } = await bucket.upload(path, bytes, { contentType: type.mime });
    if (error) problem(502, "image_upload_failed");
    return { path };
  });
}
