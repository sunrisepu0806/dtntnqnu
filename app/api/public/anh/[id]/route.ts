import { docAnh } from "@/lib/web-phu-ban-do";

// Ảnh của điểm đến. Mỗi mã ảnh không bao giờ đổi nội dung nên được lưu đệm lâu.
// Chỉ trả ảnh, không cho chạy gì khác: chặn đoán loại tệp và tắt mọi script.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const anh = await docAnh((await params).id).catch(() => null);
  if (!anh) return new Response(null, { status: 404, headers: { "Cache-Control": "public, max-age=60" } });
  return new Response(new Uint8Array(anh.bytes), { headers: {
    "Content-Type": anh.loai, "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox", "Cross-Origin-Resource-Policy": "cross-origin",
  } });
}
