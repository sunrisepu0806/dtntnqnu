import { notFound } from "next/navigation";
import { memberArea } from "@/lib/member-trial";
import TheThanhVienDesk from "./TheThanhVienDesk";

export const metadata = { title: "Thẻ thành viên" };

// Đăng kí thẻ đến từ khu thành viên, nên chỉ mở khi khu đó đang chạy
export default function TheThanhVienPage() {
  if (!memberArea()) notFound();
  return <TheThanhVienDesk />;
}
