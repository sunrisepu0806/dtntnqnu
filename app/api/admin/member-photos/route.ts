import { requireAdmin } from "@/lib/admin-guard";
import { AttendanceError } from "@/lib/attendance-service";
import { saveMemberPhoto } from "@/lib/member-photos";

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

/** Admin gắn ảnh (đã thu nhỏ) cho một hồ sơ theo mã sinh viên. */
export async function POST(request: Request) {
  try {
    const session = await requireAdmin();
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new AttendanceError("Dữ liệu chưa hợp lệ.", 415);
    const text = await request.text();
    if (text.length > 300_000) throw new AttendanceError("Ảnh quá lớn.", 413);
    let body: Record<string, unknown>;
    try { body = Object(JSON.parse(text)); } catch { throw new AttendanceError("Dữ liệu chưa hợp lệ."); }
    return json(await saveMemberPhoto(session, body.mssv, body.anh));
  } catch (error) {
    if (error instanceof AttendanceError) return json({ error: error.message }, error.status);
    console.error("Member photo failed:", error instanceof Error ? error.name : "unknown");
    return json({ error: "Chưa lưu được ảnh. Vui lòng thử lại." }, 500);
  }
}
