import { useCallback } from "react";
import { api } from "../api/client";
import type { Notification } from "../api/types";
import { useResource } from "./useResource";

/** The API may report `read` as "0"/"1" or a boolean depending on storage. */
export function notificationIsUnread(notification: Notification): boolean {
  return notification.read !== "1" && notification.read !== true;
}

/**
 * The signed-in member's in-app notifications, with helpers to mark one or all
 * as read. The list polls in the background so the bell count stays current.
 */
export function useNotifications(enabled = true) {
  const { data, loading, error, reload } = useResource<Notification[]>(
    () => (enabled ? api<Notification[]>("/api/notifications") : Promise.resolve([])),
    [enabled],
    30000,
  );

  const notifications = data ?? [];
  const unreadCount = notifications.filter(notificationIsUnread).length;

  const markRead = useCallback(
    async (notificationId: string) => {
      await api(`/api/notifications/${encodeURIComponent(notificationId)}/read`, { method: "POST" });
      await reload();
    },
    [reload],
  );

  const markAllRead = useCallback(async () => {
    await api("/api/notifications/read-all", { method: "POST" });
    await reload();
  }, [reload]);

  return { notifications, unreadCount, loading, error, markRead, markAllRead, reload };
}
