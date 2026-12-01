import { afterEach, inject } from "vite-plus/test";

const serverUrl = inject("serverUrl");

/** メッセージが届くのを待つ時間 */
const TIMEOUT = 3000;

// Node.js の WebSocket は2つめの引数でヘッダーを付けられる（ブラウザには無い）
const NodeWebSocket = WebSocket as unknown as new (
  url: URL,
  init: { headers: Record<string, string> },
) => WebSocket;

/** テストで開いた接続。テストが失敗しても、終わったら閉じる */
const openClients = new Set<Client>();
afterEach(() => {
  // 閉じるのを待たない。サーバーから閉じた接続は、開発サーバーでは close が届くのが遅いため
  for (const client of openClients) client.dispose();
  openClients.clear();
});

/** WebSocket の接続。届いたメッセージを順に取り出せる */
export class Client {
  private readonly ws: WebSocket;
  private readonly received: unknown[] = [];
  private waiting: ((message: unknown) => void) | undefined;
  /** 閉じられたときの close コード */
  readonly closed: Promise<number>;
  /** つながったか。開く前に error になるか閉じたら false */
  readonly opened: Promise<boolean>;

  /**
   * role を省くと、クエリに role を付けない。clientId を渡すと、クエリの client に付ける。
   * spectator が true なら、クエリに spectator=1 を付ける（野次専門）
   */
  constructor(
    roomCode: string,
    role?: string,
    clientId?: string,
    spectator = false,
    ip: string = crypto.randomUUID(),
    screenToken?: string,
  ) {
    const url = new URL(`/api/rooms/${roomCode}/ws`, serverUrl);
    if (role !== undefined) url.searchParams.set("role", role);
    if (clientId !== undefined) url.searchParams.set("client", clientId);
    if (spectator) url.searchParams.set("spectator", "1");
    url.protocol = "ws:";
    this.ws = new NodeWebSocket(url, { headers: { "cf-connecting-ip": ip } });
    openClients.add(this);
    this.ws.addEventListener("message", (event) => {
      const message: unknown = JSON.parse(event.data as string);
      if (this.waiting) {
        this.waiting(message);
        this.waiting = undefined;
      } else {
        this.received.push(message);
      }
    });
    this.closed = new Promise((resolve) => {
      this.ws.addEventListener("close", (event) => resolve(event.code));
    });
    // 開発サーバーでつながらなかったときは、error だけが届き、close は届かない
    this.opened = new Promise((resolve) => {
      this.ws.addEventListener("open", () => {
        if (screenToken !== undefined) {
          this.ws.send(JSON.stringify({ type: "auth", token: screenToken }));
        }
        resolve(true);
      });
      this.ws.addEventListener("error", () => resolve(false));
      this.ws.addEventListener("close", () => resolve(false));
    });
  }

  static screen(roomCode: string, screenToken: string): Client {
    return new Client(roomCode, "screen", undefined, false, undefined, screenToken);
  }

  /** 次のメッセージ。届いていなければ待つ */
  next(): Promise<unknown> {
    if (this.received.length > 0) return Promise.resolve(this.received.shift());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // あとから届いたメッセージを、待つのをやめたところに渡さない
        this.waiting = undefined;
        reject(new Error("メッセージが届きません"));
      }, TIMEOUT);
      this.waiting = (message) => {
        clearTimeout(timer);
        resolve(message);
      };
    });
  }

  /** まだ取り出していないメッセージの数 */
  get pending(): number {
    return this.received.length;
  }

  async send(data: string): Promise<void> {
    if (this.ws.readyState === WebSocket.CONNECTING) {
      await new Promise((resolve) => this.ws.addEventListener("open", resolve, { once: true }));
    }
    this.ws.send(data);
  }

  /** まだ開いていれば閉じる。閉じるのは待たない */
  dispose(): void {
    if (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN) {
      this.ws.close();
    }
  }

  async close(): Promise<void> {
    this.ws.close();
    await this.closed;
  }
}

/**
 * スクリーンとスマホをつなぐ。phoneCount を省くと関節が埋まるまで4台をつなぐ。
 * clientIds を渡すと、i 台目のスマホは clientIds[i] を client に付ける
 */
export async function fillRoom(
  roomCode: string,
  screenToken: string,
  clientIds: (string | undefined)[] = [],
  phoneCount = 4,
): Promise<{ screen: Client; phones: Client[] }> {
  const screen = Client.screen(roomCode, screenToken);
  await screen.next();
  const phones: Client[] = [];
  for (let i = 0; i < phoneCount; i++) {
    const phone = new Client(roomCode, "phone", clientIds[i]);
    await phone.next(); // joined
    await screen.next(); // room
    phones.push(phone);
  }
  return { screen, phones };
}
