import { redirect } from "next/navigation";
import { requireCallsPage } from "@/lib/auth/calls-access";

/** No operators index: the breadcrumb "Оператори" leads to the operators settings tab. */
export default async function CallOperatorsIndex() {
  await requireCallsPage();
  redirect("/admin/calls/settings?tab=operators");
}
