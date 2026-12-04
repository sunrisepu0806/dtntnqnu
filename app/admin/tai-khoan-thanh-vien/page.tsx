import { notFound } from "next/navigation";
import { memberArea } from "@/lib/member-trial";
import MemberAccounts from "./MemberAccounts";

export default function MemberAccountsPage() {
  if (!memberArea()) notFound();
  return <MemberAccounts />;
}
