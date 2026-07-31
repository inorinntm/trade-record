import { eq } from "drizzle-orm";
import { ensureUserWorkspace } from "../../../db/bootstrap";
import { getDb, getFiles } from "../../../db";
import { attachments, trades } from "../../../db/schema";
import { requireOwnedValue, scopedValue, userDataScope } from "../../../lib/user-scope";

const allowed = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf"]);
const maxBytes = 8 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    const scope = userDataScope(request);
    await ensureUserWorkspace(scope.settingsId);
    const form = await request.formData();
    const file = form.get("file");
    const rawTradeId = String(form.get("tradeId") ?? "");
    if (!(file instanceof File)) return Response.json({ error: "请选择文件" }, { status: 400 });
    if (!rawTradeId) return Response.json({ error: "缺少 Trade ID" }, { status: 400 });
    const tradeId = requireOwnedValue(scope, rawTradeId);
    if (!allowed.has(file.type)) return Response.json({ error: "仅支持 PNG、JPEG、WebP 和 PDF" }, { status: 400 });
    if (file.size > maxBytes) return Response.json({ error: "文件不能超过 8MB" }, { status: 400 });
    const db = getDb();
    const trade = await db.select({ id: trades.id }).from(trades).where(eq(trades.id, tradeId)).limit(1);
    if (!trade[0]) return Response.json({ error: "Trade ID 不存在" }, { status: 404 });
    const id = scopedValue(scope, crypto.randomUUID());
    const extension = file.type === "image/png" ? "png" : file.type === "image/jpeg" ? "jpg" : file.type === "image/webp" ? "webp" : "pdf";
    const objectKey = `trade-attachments/${tradeId}/${id}.${extension}`;
    await getFiles().put(objectKey, await file.arrayBuffer(), { httpMetadata: { contentType: file.type }, customMetadata: { originalName: file.name } });
    const now = new Date().toISOString();
    await db.insert(attachments).values({ id, tradeId, reviewId: null, filename: file.name.slice(0, 200), contentType: file.type, size: file.size, objectKey, createdAt: now, updatedAt: now });
    return Response.json({ ok: true, id }, { status: 201 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "上传失败" }, { status: 500 });
  }
}
