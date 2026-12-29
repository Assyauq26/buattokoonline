import { HttpError } from "./response";

export async function readBoundedJson(req: Request, maxBytes = 4096): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) throw new HttpError("Data diperlukan", 422);
  let size = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      throw new HttpError("Data terlalu besar", 413);
    }
    chunks.push(value);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new HttpError("Data tidak valid", 422); }
}
