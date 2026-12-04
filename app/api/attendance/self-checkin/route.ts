import { AttendanceError } from "@/lib/attendance-service";
import { memberTrial } from "@/lib/member-trial";
import { readSession } from "@/lib/server-session";
import { demQr, dongQr, moQr } from "@/lib/tu-diem-danh";

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

// Màn hình QR tự điểm danh: mở, đếm lượt, đóng. Chỉ bật ở bản thử, như khu thành viên.
export async function POST(request: Request) {
  if (!memberTrial()) return json({ error: "Không tìm thấy." }, 404);
  try {
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new AttendanceError("Dữ liệu chưa hợp lệ.", 415);
    const text = await request.text();
    if (text.length > 2000) throw new AttendanceError("Dữ liệu quá lớn.", 413);
    let body: Record<string, unknown>;
    try { body = Object(JSON.parse(text)); } catch { throw new AttendanceError("Dữ liệu chưa hợp lệ."); }
    const session = await readSession();
    switch (body.viec) {
      case "mo": return json(await moQr(session, body));
      case "dem": return json(await demQr(session, body));
      case "dong": return json(await dongQr(session, body));
      default: throw new AttendanceError("Thao tác chưa đúng.");
    }
  } catch (error) {
    if (error instanceof AttendanceError) return json({ error: error.message }, error.status);
    console.error("Self check-in API failed:", error instanceof Error ? error.name : "unknown");
    return json({ error: "Chưa xử lý được. Bạn thử lại nhé." }, 500);
  }
}
