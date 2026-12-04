import { AttendanceError } from "@/lib/attendance-service";
import { readSession } from "@/lib/server-session";
import { kiemTraQuyen } from "@/lib/web-phu";
import { ANH_TOI_DA, taiAnh } from "@/lib/web-phu-ban-do";

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

// Nhận ảnh đã nén sẵn trong trình duyệt (thân yêu cầu là chính tệp ảnh, không qua form).
export async function POST(request: Request) {
  try {
    const session = kiemTraQuyen(await readSession());
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) throw new AttendanceError("Yêu cầu không hợp lệ.", 403);
    if (!/^image\/(webp|jpeg)$/.test(request.headers.get("content-type") ?? "")) throw new AttendanceError("Chỉ nhận ảnh JPEG hoặc WebP.", 415);
    if (Number(request.headers.get("content-length") || 0) > ANH_TOI_DA) throw new AttendanceError("Ảnh quá lớn sau khi nén. Bạn chọn ảnh khác nhé.", 413);
    const bytes = new Uint8Array(await request.arrayBuffer());
    return json(await taiAnh(session, bytes));
  } catch (error) {
    if (error instanceof AttendanceError) return json({ error: error.message }, error.status);
    console.error("Web phu image upload failed:", error instanceof Error ? error.name : "unknown");
    return json({ error: "Chưa tải được ảnh. Vui lòng thử lại." }, 500);
  }
}
