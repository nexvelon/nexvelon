"use server";

import { requireSignedIn } from "@/lib/permissions/module-access";
import type { Refusal } from "@/lib/permissions/refusal";
// QUOTE-PORTAL-2 item 7 — server actions backing the topbar notifications bell.
// Reads/writes the signed-in user's own notifications (RLS-scoped).

import { listMyNotifications, markNotificationsRead } from "@/lib/api/notifications";
import type { DbNotification } from "@/lib/types/database";

export async function getMyNotificationsAction(): Promise<DbNotification[] | Refusal> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireSignedIn(); if (__gate) return __gate; }
  try {
    return await listMyNotifications(20);
  } catch {
    return [];
  }
}

export async function markAllNotificationsReadAction(): Promise<{ ok: true } | Refusal> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireSignedIn(); if (__gate) return __gate; }
  try {
    await markNotificationsRead();
  } catch {
    /* non-fatal */
  }
  return { ok: true };
}

export async function markNotificationReadAction(id: string): Promise<{ ok: true } | Refusal> {
  /* PERM-ENFORCE-1 */ { const __gate = await requireSignedIn(); if (__gate) return __gate; }
  try {
    await markNotificationsRead(id);
  } catch {
    /* non-fatal */
  }
  return { ok: true };
}
