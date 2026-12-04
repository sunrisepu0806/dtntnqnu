import { AttendanceError } from "@/lib/attendance-service";
import { memberTrial } from "@/lib/member-trial";
import { readSession } from "@/lib/server-session";
import { kiemTraQuyenThongBao, suaThongBao, xemThongBao } from "@/lib/thong-bao";

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

// Thông báo chỉ dùng cùng khu thành viên, nên đang chạy bản thử giống khu đó
async function handle(work: () => Promise<Response>) {
  if (!memberTrial()) return json({ error: "Không tìm thấy." }, 404);
  try { return await work(); } catch (error) {
    if (error instanceof AttendanceError) return json({ error: error.message }, error.status);
    console.error("Notice API failed:", error instanceof Error ? error.name : "unknown");
    return json({ error: "Chưa xử lý được. Vui lòng thử lại." }, 500);
  }
}

export async function GET() {
  return handle(async () => json(await xemThongBao(kiemTraQuyenThongBao(await readSession()))));
}

export async function POST(request: Request) {
  return handle(async () => {
    const session = kiemTraQuyenThongBao(await readSession());
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new AttendanceError("Dữ liệu chưa hợp lệ.", 415);
    const text = await request.text();
    if (text.length > 4000) throw new AttendanceError("Dữ liệu quá lớn.", 413);
    let body: unknown;
    try { body = JSON.parse(text); } catch { throw new AttendanceError("Dữ liệu chưa hợp lệ."); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new AttendanceError("Dữ liệu chưa hợp lệ.");
    return json(await suaThongBao(session, body as Record<string, unknown>));
  });
}
