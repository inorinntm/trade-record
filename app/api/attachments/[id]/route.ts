import { eq } from "drizzle-orm";
import { ensureUserWorkspace } from "../../../../db/bootstrap";
import { getDb, getFiles } from "../../../../db";
import { attachments } from "../../../../db/schema";
import { requireOwnedValue, userDataScope } from "../../../../lib/user-scope";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const scope = userDataScope(request);
  await ensureUserWorkspace(scope.settingsId);
  const id = requireOwnedValue(scope, (await context.params).id);
  const db = getDb();
  const rows = await db.select().from(attachments).where(eq(attachments.id, id)).limit(1);
  const metadata = rows[0];
  if (!metadata) return Response.json({ error: "附件不存在" }, { status: 404 });
  const object = await getFiles().get(metadata.objectKey);
  if (!object) return Response.json({ error: "附件内容不存在" }, { status: 404 });
  return new Response(object.body, { headers: { "content-type": metadata.contentType, "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(metadata.filename)}`, "cache-control": "private, max-age=3600" } });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const scope = userDataScope(request);
  await ensureUserWorkspace(scope.settingsId);
  const id = requireOwnedValue(scope, (await context.params).id);
  const db = getDb();
  const rows = await db.select().from(attachments).where(eq(attachments.id, id)).limit(1);
  const metadata = rows[0];
  if (!metadata) return Response.json({ error: "附件不存在" }, { status: 404 });
  await getFiles().delete(metadata.objectKey);
  await db.delete(attachments).where(eq(attachments.id, id));
  return Response.json({ ok: true });
}
