// 運営の表示に並べる Cloudflare のダッシュボード。公開リポジトリなので、アカウント ID は書かない。
// ?to=/:account/ は、ログインしているアカウントの同じページに飛ぶ（Cloudflare のドキュメントのリンクと同じ形）
export const DASHBOARD_LINKS = [
  {
    label: "Worker funyaoji のメトリクス",
    url: "https://dash.cloudflare.com/?to=/:account/workers/services/view/funyaoji/production/metrics",
  },
  {
    label: "Worker のログ（Observability）",
    url: "https://dash.cloudflare.com/?to=/:account/workers-and-pages/observability",
  },
  {
    label: "Durable Objects（Room のメトリクス）",
    url: "https://dash.cloudflare.com/?to=/:account/workers/durable-objects",
  },
  {
    label: "KV funyaoji-audio のメトリクス",
    url: "https://dash.cloudflare.com/?to=/:account/workers/kv/namespaces/768c19a488af443e863311856d712343/metrics",
  },
  {
    label: "Workers & Pages の概要（アカウントの使用量）",
    url: "https://dash.cloudflare.com/?to=/:account/workers-and-pages",
  },
] as const;
