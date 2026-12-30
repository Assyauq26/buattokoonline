import { handle } from "@/lib/response";
import { readCategoryImage } from "@/modules/catalog/category-images";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    const image = await readCategoryImage(id);
    return new Response(Buffer.from(image.data), { headers: {
      "Content-Type": "image/webp", "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff",
    } });
  });
}
