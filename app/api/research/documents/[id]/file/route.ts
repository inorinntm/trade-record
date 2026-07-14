import { ensureResearchDatabase } from "../../../../../../db/research-bootstrap";
import { getD1, getFiles } from "../../../../../../db";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  await ensureResearchDatabase();
  const { id } = await context.params;
  const row = await getD1().prepare(`SELECT title,raw_object_key AS objectKey,mime_type AS mimeType
    FROM research_documents WHERE id=? AND deleted_at IS NULL LIMIT 1`).bind(id).first<{
      title: string; objectKey: string | null; mimeType: string | null;
    }>();
  if (!row?.objectKey) return Response.json({ error: "Stored research file not found." }, { status: 404 });
  const object = await getFiles().get(row.objectKey);
  if (!object) return Response.json({ error: "Stored research file not found." }, { status: 404 });
  const download = new URL(request.url).searchParams.get("download") === "1";
  const extension = /pdf/i.test(row.mimeType || "") ? ".pdf" : /html/i.test(row.mimeType || "") ? ".html" : ".txt";
  const filename = `${row.title.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 120)}${extension}`;
  return new Response(object.body, { headers: {
    "content-type": row.mimeType || object.httpMetadata?.contentType || "application/octet-stream",
    "content-disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "cache-control": "private, max-age=3600",
  } });
}
