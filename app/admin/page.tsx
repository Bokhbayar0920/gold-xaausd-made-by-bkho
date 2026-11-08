/**
 * /admin: user management and Premium. Only reached after proxy.ts and the
 * server check in ./layout.tsx; the page checks again (layouts don't re-run
 * on every navigation), and the data itself comes from /api/admin/*, which
 * checks the caller on every request.
 */
import { redirect } from "next/navigation";
import { AdminDashboard } from "@/components/admin/AdminDashboard";
import { getAdminFromCookies } from "@/lib/server/admin";

export default async function AdminPage() {
  if (!(await getAdminFromCookies())) redirect("/");
  return <AdminDashboard />;
}
