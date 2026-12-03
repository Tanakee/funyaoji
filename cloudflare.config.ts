import { bindings, defineConfig, defineWorker, exports } from "cf/config";
import * as entrypoint from "./src/server/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: defineWorker({
    name: "funyaoji",
    compatibilityDate: "2026-11-20",
    entrypoint,
    assets: { runWorkerFirst: ["/api/*", "/audio/*"] },
    exports: {
      Room: exports.durableObject({ storage: "sqlite" }),
      Ranking: exports.durableObject({ storage: "sqlite" }),
      RoomGate: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      // 公開のリポジトリに置けない音の素材の置き場（docs/cloudflare.md の「音のファイル」）。
      // KV の namespace の funyaoji-audio の ID。プレビューは KV を ID で結ぶので、自動で作らせずに書いておく
      AUDIO: bindings.kv({ id: "768c19a488af443e863311856d712343" }),
      // 試すためだけ（src/server/og-trial.ts）。静的ファイルを Worker から読む binding と、Cloudflare Images の binding
      ASSETS: bindings.assets(),
      IMAGES: bindings.images(),
      // POST /api/rooms を IP ごとに1分に10回まで（設計の「ルームを作る API の乱用」）。
      // namespace はアカウントの中で重ならない整数。ロケーションごとに数えるので、厳密ではない
      ROOM_RATE_LIMIT: bindings.rateLimit({ namespace: "1001", simple: { limit: 10, period: 60 } }),
      // ルームがランキングに保存する回数を、スクリーンの IP ごとに1分に5回まで（設計の「ランキング」）
      RANKING_RATE_LIMIT: bindings.rateLimit({
        namespace: "1002",
        simple: { limit: 5, period: 60 },
      }),
      // 誰でも呼べる GET /api/rooms/<コード>・GET /api/rankings を IP ごとに10秒に20回まで（設計の「読み込みと接続の回数」）。
      // エンドポイントごとに別のキーで数える
      GET_RATE_LIMIT: bindings.rateLimit({ namespace: "1003", simple: { limit: 20, period: 10 } }),
      // WebSocket の接続を IP ごとに10秒に60回まで。会場で野次専門のスマホがまとめてつなぎ直しても、参加中のスマホが入れるように多くする
      WS_RATE_LIMIT: bindings.rateLimit({ namespace: "1004", simple: { limit: 60, period: 10 } }),
      SOLO_PLAY_RATE_LIMIT: bindings.rateLimit({
        namespace: "1005",
        simple: { limit: 30, period: 60 },
      }),
    },
    // 呼び出しのログは切り、サーバーが console.log で書いた出来事と例外だけを残す。
    // 例外と 5xx は Workers の Issues でまとめ、Discord に知らせる（設計の「ログ」）
    observability: { enabled: true, issues: { enabled: true }, logs: { invocationLogs: false } },
  }),
});
