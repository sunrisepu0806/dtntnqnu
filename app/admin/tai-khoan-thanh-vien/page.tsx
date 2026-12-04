import { notFound } from "next/navigation";
import { memberTrial } from "@/lib/member-trial";
import MemberAccounts from "./MemberAccounts";

export default function MemberAccountsPage() {
  if (!memberTrial()) notFound();
  return <MemberAccounts />;
}
