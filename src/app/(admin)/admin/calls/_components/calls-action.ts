import type { CallsActionMap, CallsActionName } from "@/lib/calls/admin-actions";

/**
 * Client helper for the Дзвінки section's single write endpoint (POST /api/admin/calls/action).
 * Resolves with the action's own result ({ ok: false, error } for validation problems);
 * throws on transport/HTTP errors (401/403/400/500).
 */
export async function callsAction<N extends CallsActionName>(
  name: N,
  input: CallsActionMap[N]["input"],
): Promise<CallsActionMap[N]["result"]> {
  const res = await fetch("/api/admin/calls/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, input }),
    cache: "no-store",
  });
  if (!res.ok) {
    let detail = "";
    try {
      detail = ((await res.json()) as { error?: string }).error ?? "";
    } catch {
      // non-JSON error body
    }
    throw new Error(`callsAction ${name} failed: HTTP ${res.status}${detail ? ` (${detail})` : ""}`);
  }
  return (await res.json()) as CallsActionMap[N]["result"];
}
