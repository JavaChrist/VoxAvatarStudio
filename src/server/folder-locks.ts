import { createHash } from "node:crypto";
import { folderNameKey } from "@/features/projects/organization";

/**
 * Document unique pour un nom sous un parent. Les deux créations simultanées lisent ce même
 * identifiant : la seconde transaction est rejouée quand la première le crée.
 */
export function folderNameLockId(ownerUid: string, parentId: string | null, name: string): string {
  return createHash("sha256").update(`${ownerUid}\n${parentId ?? ""}\n${folderNameKey(name)}`).digest("hex");
}
