import { requireAdmin } from "@/lib/admin-guard";
import { AttendanceError } from "@/lib/attendance-service";
import { changeFees, viewFees } from "@/lib/fees";
import { memberTrial } from "@/lib/member-trial";

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

async function handle(work: () => Promise<Response>) {
  if (!memberTrial()) return json({ error: "Phần này chỉ dùng trong bản thử trên máy." }, 404);
  try { return await work(); } catch (error) {
    if (error instanceof AttendanceError) return json({ error: error.message }, error.status);
    console.error("Fee API failed:", error instanceof Error ? error.name : "unknown");
    return json({ error: "Chưa xử lý được. Vui lòng thử lại." }, 500);
  }
}

export async function GET(request: Request) {
  return handle(async () => json(await viewFees(await requireAdmin(), Number(new URL(request.url).searchParams.get("ky")) || undefined)));
}

export async function POST(request: Request) {
  return handle(async () => {
    const session = await requireAdmin();
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new AttendanceError("Dữ liệu chưa hợp lệ.", 415);
    const text = await request.text();
    if (text.length > 20000) throw new AttendanceError("Dữ liệu quá lớn.", 413);
    let body: unknown;
    try { body = JSON.parse(text); } catch { throw new AttendanceError("Dữ liệu chưa hợp lệ."); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new AttendanceError("Dữ liệu chưa hợp lệ.");
    return json(await changeFees(session, body as Record<string, unknown>));
  });
}
