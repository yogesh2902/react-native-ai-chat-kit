import { Platform } from 'react-native';

type NotificationResponse = { notification: { request: { content: { data?: unknown } } } };
/** The parts of `expo-notifications` this uses. */
export type NotificationsModule = {
  getPermissionsAsync(): Promise<{ granted: boolean }>;
  requestPermissionsAsync(): Promise<{ granted: boolean }>;
  getExpoPushTokenAsync(options?: any): Promise<{ data: string }>;
  setNotificationChannelAsync(id: string, channel: any): Promise<unknown>;
  addNotificationResponseReceivedListener(listener: (response: any) => void): { remove(): void };
  getLastNotificationResponseAsync(): Promise<unknown>;
  clearLastNotificationResponseAsync?: () => Promise<void>;
  AndroidImportance?: { DEFAULT: number };
};

export type ReplyNotifications = {
  /** Asks the user for permission. Call it when it makes sense to them, not at launch. True if allowed. */
  enable(): Promise<boolean>;
  /** The token of this device, or undefined while notifications aren't allowed. Never asks. */
  getPushToken(): Promise<string | undefined>;
  /** Called with the chat's id when the user taps a notification, also when that opened the app. Returns a cleanup function. */
  onOpen(listener: (chatId: string | undefined) => void): () => void;
};

/**
 * Notifications for replies that finish while the app is closed:
 *
 *   import * as Notifications from 'expo-notifications';
 *   const notifications = createExpoNotifications({ Notifications, projectId });
 *   createStreamTransport({ url, background: { getPushToken: notifications.getPushToken } });
 */
export function createExpoNotifications(options: {
  Notifications: NotificationsModule;
  /** Your EAS project id: `Constants.expoConfig?.extra?.eas?.projectId`. */
  projectId?: string;
  /** Name of the Android notification channel in the system settings. Default "Chat replies". */
  channelName?: string;
}): ReplyNotifications {
  const { Notifications, projectId } = options;
  let token: Promise<string> | undefined;
  let channel: Promise<unknown> | undefined;
  const prepare = () =>
    Platform.OS === 'android'
      ? (channel ??= Notifications.setNotificationChannelAsync('chat-replies', { name: options.channelName ?? 'Chat replies', importance: Notifications.AndroidImportance?.DEFAULT ?? 5 }))
      : Promise.resolve();

  return {
    async enable() {
      await prepare(); // Android only asks once there is a channel
      if ((await Notifications.getPermissionsAsync()).granted) return true;
      return (await Notifications.requestPermissionsAsync()).granted;
    },
    async getPushToken() {
      try {
        if (!(await Notifications.getPermissionsAsync()).granted) return undefined;
        await prepare();
        token ??= Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined).then((t) => t.data);
        return await token;
      } catch {
        token = undefined; // offline, or a simulator: try again with the next question
        return undefined;
      }
    },
    onOpen(listener) {
      let active = true;
      const handled = new Set<unknown>();
      const open = (response: unknown) => {
        const r = response as (NotificationResponse & { notification: { request: { identifier?: string } } }) | null | undefined;
        const data = r?.notification?.request?.content?.data as { type?: unknown; chatId?: unknown } | undefined;
        const id = r?.notification?.request?.identifier ?? r;
        if (!active || data?.type !== 'chat-reply' || handled.has(id)) return;
        handled.add(id);
        void Notifications.clearLastNotificationResponseAsync?.().catch(() => {});
        listener(typeof data.chatId === 'string' ? data.chatId : undefined);
      };
      const subscription = Notifications.addNotificationResponseReceivedListener(open);
      Notifications.getLastNotificationResponseAsync().then(open, () => {});
      return () => {
        active = false;
        subscription.remove();
      };
    },
  };
}
