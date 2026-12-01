"use server";
import { revalidatePath } from "next/cache";
import { getDb, saveSettings } from "@agentledger/shared";

function money(v: FormDataEntryValue | null): number | null {
  const s = String(v ?? "").trim();
  if (s === "") return null;
  const n = Number(s.replace(/[£$,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export async function saveGuardrails(form: FormData) {
  const day = Number(form.get("resetDay"));
  await saveSettings({
    monthlyCeiling: money(form.get("monthlyCeiling")),
    defaultSessionCeiling: money(form.get("defaultSessionCeiling")),
    ...(Number.isFinite(day) && day >= 1 ? { resetDay: day } : {}),
  });
  revalidatePath("/spend");
}

export async function saveSessionCeiling(form: FormData) {
  const id = String(form.get("sessionId") ?? "");
  if (!id) return;
  await getDb().session.update({ where: { id }, data: { ceiling: money(form.get("ceiling")) } });
  revalidatePath(`/sessions/${encodeURIComponent(id)}`);
}
