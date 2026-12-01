import { useState } from "react";
import { Link } from "react-router-dom";
import { Bell, CheckCheck } from "lucide-react";
import type { Notification } from "../api/types";
import { notificationIsUnread } from "../hooks/useNotifications";
import { timeAgo } from "../lib/format";

interface NotificationBellProps {
  notifications: Notification[];
  unreadCount: number;
  onMarkRead: (notificationId: string) => void;
  onMarkAllRead: () => void;
}

/**
 * Compact inbox trigger for the dashboard header. The full list also appears
 * as a card on the dashboard, so this stays short: five newest items.
 */
export function NotificationBell({ notifications, unreadCount, onMarkRead, onMarkAllRead }: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const recent = notifications.slice(0, 5);

  return (
    <div className="relative" onKeyDown={(event) => event.key === "Escape" && setOpen(false)}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={`Notifications${unreadCount > 0 ? `, ${unreadCount} unread` : ""}`}
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-xl border border-stone-300/90 bg-white/90 text-stone-600 shadow-sm transition hover:border-brand-300 hover:bg-brand-50/60 hover:text-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:border-stone-700 dark:bg-stone-900/80 dark:text-stone-300 dark:hover:border-brand-700 dark:hover:bg-brand-500/10 dark:hover:text-brand-200"
      >
        <Bell className="h-5 w-5" aria-hidden />
        {unreadCount > 0 && (
          <span className="absolute -right-1.5 -top-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-brand-600 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white ring-2 ring-white dark:ring-stone-950">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-30 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-stone-200/90 bg-white shadow-card-hover dark:border-stone-800 dark:bg-stone-900">
          <div className="flex items-center justify-between gap-2 border-b border-stone-200/80 px-4 py-3 dark:border-stone-800/80">
            <p className="text-sm font-semibold text-stone-900 dark:text-stone-100">Notifications</p>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={onMarkAllRead}
                className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300"
              >
                <CheckCheck className="h-3.5 w-3.5" aria-hidden /> Mark all read
              </button>
            )}
          </div>

          {recent.length === 0 ? (
            <p className="px-4 py-6 text-sm text-stone-500 dark:text-stone-400">You're all caught up.</p>
          ) : (
            <ul className="max-h-80 divide-y divide-stone-100 overflow-y-auto dark:divide-stone-800">
              {recent.map((notification) => {
                const unread = notificationIsUnread(notification);
                const content = (
                  <>
                    <span
                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${unread ? "bg-brand-500" : "bg-transparent"}`}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1">
                      <span
                        className={`block truncate text-sm ${
                          unread
                            ? "font-semibold text-stone-900 dark:text-stone-100"
                            : "font-medium text-stone-700 dark:text-stone-300"
                        }`}
                      >
                        {notification.title}
                      </span>
                      <span className="mt-0.5 block line-clamp-2 text-xs leading-relaxed text-stone-500 dark:text-stone-400">
                        {notification.body}
                      </span>
                      <span className="mt-1 block text-[11px] text-stone-400 dark:text-stone-500">
                        {timeAgo(notification.created_at)}
                      </span>
                    </span>
                  </>
                );

                return (
                  <li key={notification.notification_id}>
                    {notification.link ? (
                      <Link
                        to={notification.link}
                        onClick={() => {
                          if (unread) onMarkRead(notification.notification_id);
                          setOpen(false);
                        }}
                        className="flex items-start gap-2.5 px-4 py-3 transition hover:bg-stone-50 dark:hover:bg-stone-800/50"
                      >
                        {content}
                      </Link>
                    ) : (
                      <button
                        type="button"
                        onClick={() => unread && onMarkRead(notification.notification_id)}
                        className="flex w-full items-start gap-2.5 px-4 py-3 text-left transition hover:bg-stone-50 dark:hover:bg-stone-800/50"
                      >
                        {content}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {notifications.length > recent.length && (
            <p className="border-t border-stone-200/80 px-4 py-2.5 text-xs text-stone-500 dark:border-stone-800/80 dark:text-stone-400">
              +{notifications.length - recent.length} older notification{notifications.length - recent.length === 1 ? "" : "s"} on your dashboard
            </p>
          )}
        </div>
      )}
    </div>
  );
}
