import { notFound } from "next/navigation";
import { memberArea } from "@/lib/member-trial";
import FeeDesk from "./FeeDesk";

// Thu tiền: bản thử trên máy, hoặc web thật khi đã mở khu thành viên (chỉ thu tay qua tổ trưởng)
export default function FeesPage() {
  if (!memberArea()) notFound();
  return <FeeDesk />;
}
