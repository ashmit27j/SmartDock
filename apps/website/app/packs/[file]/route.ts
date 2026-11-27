import { serializePack } from "@autoexcel/recipes";
import { galleryPack, galleryPacks } from "@/lib/gallery";

/** Static `.aetoolbar` downloads for every gallery pack (import via Toolbars & tools → Import). */
export const dynamic = "force-static";

export function generateStaticParams() {
  return galleryPacks().map((p) => ({ file: `${p.slug}.aetoolbar` }));
}

export async function GET(_req: Request, ctx: { params: Promise<{ file: string }> }) {
  const { file } = await ctx.params;
  const p = galleryPack(file.replace(/\.aetoolbar$/, ""));
  if (!p) return new Response("Not found", { status: 404 });
  return new Response(serializePack(p.pack), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${p.slug}.aetoolbar"`,
    },
  });
}
