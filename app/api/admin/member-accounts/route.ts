import { AttendanceError } from "@/lib/attendance-service";
import { requireAdmin } from "@/lib/admin-guard";
import { createMemberAccount, createMissingAccounts, listMemberAccounts, MemberError, resetMemberPassword, sendMemberLink, updateMemberAccount } from "@/lib/member-accounts";
import { memberTrial } from "@/lib/member-trial";

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

async function handle(work: () => Promise<Response>) {
  if (!memberTrial()) return json({ error: "Phần này chỉ dùng trong bản thử trên máy." }, 404);
  try { return await work(); } catch (error) {
    if (error instanceof MemberError || error instanceof AttendanceError) return json({ error: error.message }, error.status);
    return json({ error: "Chưa xử lý được tài khoản. Vui lòng thử lại." }, 500);
  }
}

export async function GET() {
  return handle(async () => { await requireAdmin(); return json(await listMemberAccounts()); });
}

export async function POST(request: Request) {
  return handle(async () => {
    const session = await requireAdmin();
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new MemberError("Dữ liệu chưa hợp lệ.", 415);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") throw new MemberError("Dữ liệu chưa hợp lệ.");
    if (body.action === "create-missing") {
      const result = await createMissingAccounts(session);
      return json({ ...await listMemberAccounts(), ...result });
    }
    if (body.action === "create") await createMemberAccount(session, body);
    else if (body.action === "update") await updateMemberAccount(session, body);
    else if (body.action === "reset") await resetMemberPassword(session, body);
    else if (body.action === "link") await sendMemberLink(session, body);
    else throw new MemberError("Thao tác chưa hợp lệ.");
    return json(await listMemberAccounts());
  });
}
