import { AttendanceError } from "@/lib/attendance-service";
import { readSession } from "@/lib/server-session";
import { kiemTraQuyen } from "@/lib/web-phu";
import { suaBanDo, xemBanDo } from "@/lib/web-phu-ban-do";

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

async function handle(work: () => Promise<Response>) {
  try { return await work(); } catch (error) {
    if (error instanceof AttendanceError) return json({ error: error.message }, error.status);
    console.error("Web phu map API failed:", error instanceof Error ? error.name : "unknown");
    return json({ error: "Chưa xử lý được. Vui lòng thử lại." }, 500);
  }
}

export async function GET() {
  return handle(async () => json(await xemBanDo(kiemTraQuyen(await readSession()))));
}

export async function POST(request: Request) {
  return handle(async () => {
    const session = kiemTraQuyen(await readSession());
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new AttendanceError("Dữ liệu chưa hợp lệ.", 415);
    const text = await request.text();
    if (text.length > 8000) throw new AttendanceError("Dữ liệu quá lớn.", 413);
    let body: unknown;
    try { body = JSON.parse(text); } catch { throw new AttendanceError("Dữ liệu chưa hợp lệ."); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new AttendanceError("Dữ liệu chưa hợp lệ.");
    return json(await suaBanDo(session, body as Record<string, unknown>));
  });
}
