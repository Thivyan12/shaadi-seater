import { cfg } from "./config";
export interface NotificationService { send(to: string, message: string): Promise<{ status: "SENT" | "FAILED"; provider_message_id: string }>; }
class MockNotificationProvider implements NotificationService {
  async send(to: string, message: string) { console.log(`[MOCK SMS] to=${to} msg="${message}"`); return { status: "SENT" as const, provider_message_id: `mock-${Date.now()}` }; }
}
export const notifier: NotificationService = (() => {
  if (cfg.notificationProvider === "MOCK") return new MockNotificationProvider();
  throw new Error("Only MOCK notifications are available in the local phase");
})();
