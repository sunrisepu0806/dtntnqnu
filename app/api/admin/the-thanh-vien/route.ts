import { AttendanceError } from "@/lib/attendance-service";
import { memberArea } from "@/lib/member-trial";
import { readSession } from "@/lib/server-session";
import { anhDangKyThe, dsDangKyThe, kiemTraQuyenThe, xuLyDangKyThe } from "@/lib/the-thanh-vien";

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

// Đăng kí thẻ đến từ khu thành viên, nên chạy cùng lúc với khu đó
async function handle(work: () => Promise<Response>) {
  if (!memberArea()) return json({ error: "Không tìm thấy." }, 404);
  try { return await work(); } catch (error) {
    if (error instanceof AttendanceError) return json({ error: error.message }, error.status);
    console.error("Member card API failed:", error instanceof Error ? error.name : "unknown");
    return json({ error: "Chưa xử lý được. Vui lòng thử lại." }, 500);
  }
}

/** Không có tham số: danh sách đăng kí. ?anh=<hồ sơ>: ảnh dùng cho thẻ của hồ sơ đó. */
export async function GET(request: Request) {
  return handle(async () => {
    const session = kiemTraQuyenThe(await readSession());
    const anh = new URL(request.url).searchParams.get("anh");
    return json(anh ? await anhDangKyThe(session, anh) : await dsDangKyThe(session));
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const session = kiemTraQuyenThe(await readSession());
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new AttendanceError("Dữ liệu chưa hợp lệ.", 415);
    const text = await request.text();
    if (text.length > 2000) throw new AttendanceError("Dữ liệu quá lớn.", 413);
    let body: unknown;
    try { body = JSON.parse(text); } catch { throw new AttendanceError("Dữ liệu chưa hợp lệ."); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new AttendanceError("Dữ liệu chưa hợp lệ.");
    return json(await xuLyDangKyThe(session, body as Record<string, unknown>));
  });
}
