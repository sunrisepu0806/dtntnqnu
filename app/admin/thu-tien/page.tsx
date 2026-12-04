import { notFound } from "next/navigation";
import { memberTrial } from "@/lib/member-trial";
import FeeDesk from "./FeeDesk";

// Bản thử với Firebase giả lập: trên web thật luôn trả về trang 404
export default function FeesPage() {
  if (!memberTrial()) notFound();
  return <FeeDesk />;
}
