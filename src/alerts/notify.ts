import type { NotifyPermission } from '../ui/passesPanel';

export interface SystemAlert {
  title: string;
  body: string;
  key: string;
}

export function notificationPermission(): NotifyPermission {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

/** Asks the browser for permission (must follow a click). Resolves to the resulting state. */
export async function requestNotificationPermission(): Promise<NotifyPermission> {
  if (typeof Notification === 'undefined') return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/**
 * Shows an operating-system notification. Goes through the service worker when there is one,
 * because phones refuse `new Notification()`; falls back to the plain API. Returns whether one was shown.
 */
export async function showSystemNotification(alert: SystemAlert): Promise<boolean> {
  if (notificationPermission() !== 'granted') return false;
  const base = import.meta.env.BASE_URL;
  const options: NotificationOptions = {
    body: alert.body,
    tag: alert.key, // the same pass never stacks two notifications
    icon: `${base}icons/icon-192.png`,
    badge: `${base}icons/icon-192.png`,
  };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      await reg.showNotification(alert.title, options);
      return true;
    }
    new Notification(alert.title, options);
    return true;
  } catch {
    return false;
  }
}
