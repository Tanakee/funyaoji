import type { ClientOptions } from "../../net/client.ts";
import { webSocketTransport } from "../../net/websocket.ts";
import type { UsageEstimate } from "./usage.ts";

const RELAYED_TYPES = new Set([
  "tilt",
  "pong",
  "start",
  "retry",
  "ready",
  "set-team-name",
  "heckle",
]);

export function countingTransport(usage: UsageEstimate): NonNullable<ClientOptions["transport"]> {
  return (url) => (handlers) => {
    let open = false;
    const stopCountingTime = () => {
      if (!open) return;
      open = false;
      usage.socketClosed(Date.now());
    };
    const transport = webSocketTransport(url)({
      onOpen() {
        open = true;
        usage.socketOpened(Date.now());
        handlers.onOpen();
      },
      onClose(info) {
        stopCountingTime();
        handlers.onClose(info);
      },
      onMessage(data) {
        // connectScreen が取り除く pong や順序の古い tilt も、通信の使用量には入る
        try {
          if (RELAYED_TYPES.has(JSON.parse(data)?.type)) usage.record("received", Date.now());
        } catch {
          // JSON 以外のフレームは中継メッセージに数えない
        }
        handlers.onMessage(data);
      },
    });
    return {
      send(data) {
        const sent = transport.send(data);
        if (sent) usage.record("sent", Date.now());
        return sent;
      },
      close() {
        stopCountingTime();
        transport.close();
      },
    };
  };
}
