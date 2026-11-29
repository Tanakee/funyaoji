export const DAILY_REQUEST_LIMIT = 100_000;
export const REQUESTS_PER_PLAY = 1_760;
export const USAGE_FLUSH_MS = 5_000;
export const USAGE_STORAGE_KEY = "funyaoji:cf-usage";
const DAY_MS = 86_400_000;
const MESSAGES_PER_REQUEST = 20;

interface Counts {
  connections: number;
  http: number;
  sent: number;
  received: number;
  phoneHeartbeats: number;
  alarms: number;
}

export function estimateRequests(counts: Counts): number {
  return (
    counts.connections +
    counts.http +
    counts.alarms +
    (counts.sent + counts.received + counts.phoneHeartbeats) / MESSAGES_PER_REQUEST
  );
}

type CountedEvent = "connections" | "http" | "sent" | "received";
type UsageStorage = Pick<Storage, "getItem" | "setItem">;

export class UsageEstimate {
  private readonly counts: Counts = {
    connections: 0,
    http: 0,
    sent: 0,
    received: 0,
    phoneHeartbeats: 0,
    alarms: 0,
  };
  private day: number;
  private pending = 0;
  private saved = 0;
  private storageAvailable = false;
  private lastAt: number;
  private openSockets = 0;
  private phones = 0;
  private readonly storage: () => UsageStorage | undefined;

  constructor(now: number, storage: () => UsageStorage | undefined) {
    this.day = Math.floor(now / DAY_MS);
    this.lastAt = now;
    this.storage = storage;
  }

  private updateDay(now: number): void {
    const day = Math.floor(now / DAY_MS);
    if (this.day === day) return;
    this.day = day;
    this.saved = 0;
    this.pending = 0;
  }

  record(event: CountedEvent, now: number, count = 1): void {
    this.updateDay(now);
    this.counts[event] += count;
    this.pending += event === "sent" || event === "received" ? count / MESSAGES_PER_REQUEST : count;
  }

  socketOpened(now: number): void {
    this.advance(now);
    this.openSockets++;
    this.record("connections", now);
  }

  socketClosed(now: number): void {
    this.advance(now);
    this.openSockets--;
  }

  setPhones(phones: number, now: number): void {
    this.advance(now);
    this.phones = phones;
  }

  private advance(now: number): void {
    this.updateDay(now);
    const elapsed = Math.max(0, now - this.lastAt);
    if (this.openSockets > 0 && elapsed > 0) {
      const alarms = (elapsed / 60_000) * 5;
      const phoneHeartbeats = (elapsed / 5_000) * this.phones;
      this.counts.alarms += alarms;
      this.counts.phoneHeartbeats += phoneHeartbeats;
      // 日付をまたいで止まっていたタイマーでも、今日の分だけを保存する
      const elapsedToday = Math.min(elapsed, now - this.day * DAY_MS);
      this.pending += (alarms + phoneHeartbeats / MESSAGES_PER_REQUEST) * (elapsedToday / elapsed);
    }
    this.lastAt = now;
  }

  flush(now: number): void {
    this.advance(now);
    try {
      const storage = this.storage();
      if (!storage) {
        this.storageAvailable = false;
        return;
      }
      const day = new Date(this.day * DAY_MS).toISOString().slice(0, 10);
      const stored = storage.getItem(USAGE_STORAGE_KEY);
      let previous = 0;
      if (stored !== null) {
        try {
          const value = JSON.parse(stored);
          if (value?.day === day && Number.isFinite(value.requests) && value.requests >= 0)
            previous = value.requests;
        } catch {
          // 古い形式や壊れた値は、0 から数え直す
        }
      }
      // 別のタブが保存した分を読み直してから、このタブの差分を足す
      const requests = previous + this.pending;
      storage.setItem(USAGE_STORAGE_KEY, JSON.stringify({ day, requests }));
      this.saved = requests;
      this.pending = 0;
      this.storageAvailable = true;
    } catch {
      this.storageAvailable = false;
    }
  }

  read(now: number) {
    this.advance(now);
    return {
      counts: { ...this.counts },
      tab: estimateRequests(this.counts),
      today: this.storageAvailable ? this.saved + this.pending : undefined,
    };
  }
}
