import { banDoCongKhai } from "@/lib/web-phu-ban-do";

// Điểm đến mới cho bản đồ web chính. Lưu đệm 5 phút ở CDN để không tốn lượt đọc Firestore mỗi lượt xem.
export async function GET() {
  try {
    return Response.json({ diem: await banDoCongKhai() }, { headers: { "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600" } });
  } catch (error) {
    console.error("Public map failed:", error instanceof Error ? error.name : "unknown");
    return Response.json({ error: "Chưa tải được." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
