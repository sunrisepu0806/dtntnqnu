import { AttendanceError } from "@/lib/attendance-service";
import { tickGroupFee, viewGroupFees } from "@/lib/fees";
import { memberTrial } from "@/lib/member-trial";
import { readSession } from "@/lib/server-session";

// Thu theo tổ: tổ trưởng tích dây, áo, quỹ cho thành viên trong tổ mình; admin xem mọi tổ
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

async function staff() {
  const session = await readSession();
  if (!session) throw new AttendanceError("Vui lòng đăng nhập lại.", 401);
  if (session.user.role !== "Quản trị viên" && session.user.role !== "Tổ trưởng") throw new AttendanceError("Chỉ tổ trưởng hoặc admin được thu tiền theo tổ.", 403);
  return session;
}

async function handle(work: () => Promise<Response>) {
  if (!memberTrial()) return json({ error: "Phần này chỉ dùng trong bản thử trên máy." }, 404);
  try { return await work(); } catch (error) {
    if (error instanceof AttendanceError) return json({ error: error.message }, error.status);
    console.error("Group fee API failed:", error instanceof Error ? error.name : "unknown");
    return json({ error: "Chưa xử lý được. Vui lòng thử lại." }, 500);
  }
}

export async function GET(request: Request) {
  return handle(async () => {
    const query = new URL(request.url).searchParams;
    return json(await viewGroupFees(await staff(), query.get("to") ?? "", Number(query.get("ky")) || undefined));
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const session = await staff();
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new AttendanceError("Dữ liệu chưa hợp lệ.", 415);
    const text = await request.text();
    if (text.length > 2000) throw new AttendanceError("Dữ liệu quá lớn.", 413);
    let body: unknown;
    try { body = JSON.parse(text); } catch { throw new AttendanceError("Dữ liệu chưa hợp lệ."); }
    if (!body || typeof body !== "object" || Array.isArray(body) || !["tich", "size", "nhan-tien"].includes(String((body as { viec?: unknown }).viec))) throw new AttendanceError("Thao tác chưa hợp lệ.", 400);
    return json(await tickGroupFee(session, body as Record<string, unknown>));
  });
}
