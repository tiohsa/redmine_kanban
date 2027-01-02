export type BrowserNotificationOptions = {
  body?: string;
  tag?: string;
};

export function requestBrowserNotificationPermission(): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'default') {
    return;
  }
  try {
    const result = Notification.requestPermission();
    if (result && typeof result.catch === 'function') {
      result.catch(() => {});
    }
  } catch {
    return;
  }
}

export function showBrowserNotification(title: string, options?: BrowserNotificationOptions): boolean {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return false;
  }
  try {
    new Notification(title, options);
    return true;
  } catch {
    return false;
  }
}
