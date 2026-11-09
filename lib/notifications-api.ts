/** Request and response shapes of /api/notifications/*, shared by the routes and the dashboard. */
import type { Lang } from "./i18n/dictionary";

/** GET /api/notifications, and the answer to every change. */
export interface NotificationSettings {
  /**
   * The account may get alerts: Premium, or the admin / trading owner. When false, the
   * bell shows the upgrade prompt and switching alerts on is refused (PREMIUM_REQUIRED).
   */
  premium: boolean;
  /** The bell: alerts on for this user (every device and Telegram). Always false without Premium. */
  enabled: boolean;
  lang: Lang;
  telegram: {
    /** The server has a bot configured. */
    available: boolean;
    linked: boolean;
    /** The linked Telegram account's @username, when it has one. */
    username: string | null;
  };
  push: {
    /** The server can send FCM pushes. */
    available: boolean;
    /** Devices registered for this user. */
    devices: number;
  };
}

/** PATCH /api/notifications */
export interface NotificationSettingsPatch {
  enabled?: boolean;
  lang?: Lang;
}

/** POST /api/notifications/telegram: open this link to connect Telegram. */
export interface TelegramLinkResponse {
  url: string;
  expiresAt: string;
}
