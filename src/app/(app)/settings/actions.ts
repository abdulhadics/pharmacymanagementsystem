"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db";
import { requireActor, safe } from "@/server/session";
import { createUser, resetPassword, saveCounter, updateSettings, updateUser } from "@/server/services/admin";
import { copyBackupTo, createBackup, restoreBackup } from "@/server/services/backup";

export async function saveSettingsAction(_prev: unknown, form: FormData) {
  return safe(async () => {
    const user = await requireActor("settings.manage");
    await updateSettings(prisma, user, Object.fromEntries(form.entries()));
    revalidatePath("/", "layout");
  }, "Settings saved");
}

export async function createUserAction(_prev: unknown, form: FormData) {
  return safe(async () => {
    const user = await requireActor("users.manage");
    if (form.get("password") !== form.get("password2")) throw new Error("Passwords do not match");
    await createUser(prisma, user, { username: String(form.get("username")), fullName: String(form.get("fullName")), role: String(form.get("role")), password: String(form.get("password")) });
    revalidatePath("/settings/users");
  }, "User created");
}

export async function updateUserAction(id: number, _prev: unknown, form: FormData) {
  return safe(async () => {
    const user = await requireActor("users.manage");
    await updateUser(prisma, user, id, { fullName: String(form.get("fullName")), role: String(form.get("role")), active: form.get("active") === "on" });
    revalidatePath("/settings/users");
  }, "Saved");
}

export async function resetPasswordAction(id: number, _prev: unknown, form: FormData) {
  return safe(async () => {
    const user = await requireActor();
    if (form.get("password") !== form.get("password2")) throw new Error("Passwords do not match");
    await resetPassword(prisma, user, id, String(form.get("password")));
  }, "Password changed");
}

export async function saveCounterAction(id: number | null, _prev: unknown, form: FormData) {
  return safe(async () => {
    const user = await requireActor("settings.manage");
    await saveCounter(prisma, user, id, {
      name: String(form.get("name") ?? ""),
      receiptWidthMm: Number(form.get("receiptWidthMm")),
      openCashDrawer: form.get("openCashDrawer") === "on",
      active: id == null ? true : form.get("active") === "on",
    });
    revalidatePath("/settings/counters");
  }, "Saved");
}

export async function backupNowAction() {
  return safe(async () => {
    const user = await requireActor("backup.manage");
    const b = await createBackup(prisma, "MANUAL", user);
    revalidatePath("/settings/backup");
    return b.fileName;
  }, "Backup made");
}

export async function copyBackupAction(id: number, _prev: unknown, form: FormData) {
  return safe(async () => {
    const user = await requireActor("backup.manage");
    const target = await copyBackupTo(prisma, user, id, String(form.get("dir") ?? ""));
    return target;
  }, "Copied and checked");
}

export async function restoreBackupAction(id: number, _prev: unknown, form: FormData) {
  return safe(async () => {
    const user = await requireActor("backup.manage");
    if (String(form.get("confirm")).trim().toUpperCase() !== "RESTORE") throw new Error('Type RESTORE to confirm');
    await restoreBackup(prisma, user, { id });
    revalidatePath("/", "layout");
  }, "Restored. A safety backup of the data before the restore was made first.");
}
