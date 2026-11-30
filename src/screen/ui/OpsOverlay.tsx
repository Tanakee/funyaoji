import { useEffect, useState, type ReactNode } from "react";
import type { ConnectionState, Latency } from "../../net/client.ts";
import { JOINT_DISPLAY } from "../../shared/joints.ts";
import { JOINTS, type Joint } from "../../shared/messages.ts";
import { DASHBOARD_LINKS } from "./dashboardLinks.ts";
import {
  FPS,
  jointLevels,
  LATENCY_HISTORY_SIZE,
  LATENCY_MS,
  lowLevel,
  OpsLevel,
  UNRESPONSIVE_MISSES,
} from "./ops.ts";
import type { ScreenSession, ScreenView } from "./session.ts";
import { DAILY_REQUEST_LIMIT, REQUESTS_PER_PLAY } from "./usage.ts";

const REFRESH_MS = 250;

const PHONE_TEXT = {
  connected: "つながっている",
  waiting: "つなぎ直し待ち",
  empty: "いない",
} as const;

const LEVEL_STYLE = {
  [OpsLevel.Normal]: { className: "", symbol: "", label: "" },
  [OpsLevel.Warn]: { className: "ops-warn", symbol: "▲", label: "注意" },
  [OpsLevel.Bad]: { className: "ops-bad", symbol: "✕", label: "悪い" },
};

function connectionText(state: ConnectionState): string {
  switch (state.status) {
    case "connecting":
      return "接続中";
    case "open":
      return "接続済み";
    case "reconnecting":
      return `再接続中（${state.attempt}回目）`;
    case "closed":
      return `切断（close コード ${state.code}）`;
  }
}

function latencyText(latency: Latency | undefined): string {
  if (latency === undefined) return "-";
  if (latency.missed >= UNRESPONSIVE_MISSES) return "応答なし";
  if (latency.latest === null || latency.median === null) return "-";
  return `${Math.round(latency.latest)} / ${Math.round(latency.median)} ms`;
}

function Metric({
  label,
  level = OpsLevel.Normal,
  children,
}: {
  label: string;
  level?: OpsLevel;
  children: ReactNode;
}) {
  const { className, symbol, label: status } = LEVEL_STYLE[level];
  return (
    <div className="ops-metric">
      <dt>{label}</dt>
      <dd className={className}>
        {symbol && <span aria-label={status}>{symbol} </span>}
        {children}
      </dd>
    </div>
  );
}

function LatencyHistory({ values }: { values: readonly number[] }) {
  const height = 22;
  const width = LATENCY_HISTORY_SIZE - 1;
  const y = (ms: number) => 1 + (height - 2) * (1 - Math.min(400, Math.max(0, ms)) / 400);
  // 30点に満たない間も、1秒あたりの横幅をそろえる
  const points = values.map((ms, i) => `${LATENCY_HISTORY_SIZE - values.length + i},${y(ms)}`);
  return (
    <svg
      className="ops-sparkline"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <line x1="0" x2={width} y1={y(LATENCY_MS.warn)} y2={y(LATENCY_MS.warn)} />
      {values.length === 1 && (
        <line
          className="ops-sample"
          x1={width - 0.5}
          x2={width}
          y1={y(values[0])}
          y2={y(values[0])}
        />
      )}
      <polyline points={points.join(" ")} />
    </svg>
  );
}

function JointCard({
  joint,
  session,
  view,
  now,
}: {
  joint: Joint;
  session: ScreenSession;
  view: ScreenView;
  now: number;
}) {
  const { name, color } = JOINT_DISPLAY[joint];
  const phone = view.joints.includes(joint)
    ? "connected"
    : view.absent[joint] !== undefined
      ? "waiting"
      : "empty";
  const stats = session.ops.read(joint, now);
  const latency = session.debug.latency[joint];
  const tilt = session.debug.tilts[joint];
  const levels = jointLevels(phone, latency, stats);
  const issues = [
    { level: levels.phone, text: "つなぎ直し待ち" },
    {
      level: levels.age,
      text: levels.age === OpsLevel.Bad ? "受信が止まっている" : "受信が途切れている",
    },
    { level: levels.rate, text: "受信が少ない" },
    {
      level: levels.latency,
      text: (latency?.missed ?? 0) >= UNRESPONSIVE_MISSES ? "応答なし" : "遅延が大きい",
    },
    { level: levels.gaps, text: "番号が抜けている" },
  ];
  // 同じ深刻さなら、受信停止を受信数より先に表示する
  const issue = issues.reduce((worst, next) => (next.level > worst.level ? next : worst));
  const { className, symbol, label } = LEVEL_STYLE[issue.level];
  const age = stats.ageMs === undefined ? "-" : `${(stats.ageMs / 1_000).toFixed(1)}秒前`;

  return (
    <article className={`ops-joint ${className}`}>
      <div className="ops-joint-band" style={{ backgroundColor: color }} />
      <h4>{name}</h4>
      {symbol && (
        <p className="ops-issue">
          {symbol} {label}：{issue.text}
        </p>
      )}
      <dl>
        <Metric label="遅延（最新 / 中央値）" level={levels.latency}>
          {latencyText(latency)}
        </Metric>
        <Metric label="受信" level={levels.rate}>
          {stats.tiltsPerSecond}回/秒
        </Metric>
        <Metric label="最後の受信" level={levels.age}>
          {age}
        </Metric>
        <Metric label="番号の抜け" level={levels.gaps}>
          {stats.totalGaps}
          {stats.recentGaps > 0 && <small>（10秒で {stats.recentGaps}）</small>}
        </Metric>
        <Metric label="スマホ" level={levels.phone}>
          {PHONE_TEXT[phone]}
        </Metric>
      </dl>
      <LatencyHistory values={stats.latencyHistory} />
      <p className="ops-tilt">
        角度 {tilt ? `${tilt.angle.toFixed(1)}°` : "-"}
        <br />
        シーケンス番号 {tilt?.seq ?? "-"}
      </p>
    </article>
  );
}

const msText = (ms: number | undefined, digits = 1) =>
  ms === undefined ? "-" : `${ms.toFixed(digits)} ms`;
const countText = (count: number) => Math.round(count).toLocaleString("ja-JP");

function UsageSection({ session }: { session: ScreenSession }) {
  const { tab, today, counts } = session.usageEstimate();
  const remaining = Math.max(
    0,
    Math.floor((DAILY_REQUEST_LIMIT - (today ?? tab)) / REQUESTS_PER_PLAY),
  );
  return (
    <section>
      <h3>Cloudflare の使用量（見積もり）</h3>
      <dl>
        <Metric label="このタブを開いてから">{countText(tab)}回</Metric>
        {today !== undefined && (
          <Metric label="今日（このブラウザ）">
            {countText(today)}回{" "}
            <small>（{((100 * today) / DAILY_REQUEST_LIMIT).toFixed(2)}%）</small>
          </Metric>
        )}
      </dl>
      <p>残り 約{remaining}回遊べる（1回 ≈ 1,760）</p>
      <p className="ops-note">
        接続 {countText(counts.connections)}・HTTP {countText(counts.http)}・メッセージ 送信{" "}
        {countText(counts.sent)} / 受信 {countText(counts.received)}
      </p>
      <p className="ops-note">
        見積もり。このタブの数には、ほかのタブ・ほかの
        PC・プレビューは入らない。「今日」は同じブラウザでこのサイトを開いたタブの合計。本当の数はダッシュボードで見る。日付は
        9:00 で変わる。
      </p>
    </section>
  );
}

/** 開いている間だけ、React の外で記録した値を間引いて描く */
export function OpsOverlay({ session, view }: { session: ScreenSession; view: ScreenView }) {
  const [, refresh] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => refresh((n) => n + 1), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  const now = performance.now();
  const perf = session.gamePerf();
  const { room } = view;
  const connection =
    room.status === "ready"
      ? connectionText(room.connection)
      : room.status === "failed"
        ? `ルームの作成に失敗（${room.message}）`
        : room.status === "creating"
          ? "ルームを作成中"
          : "ひとりで遊ぶ";
  return (
    <div className="ops-overlay">
      <aside className="ops-panel" aria-labelledby="ops-heading">
        <h2 id="ops-heading">運営の表示（D で閉じる）</h2>
        <section>
          <h3>スクリーン</h3>
          <dl>
            <Metric label="接続">{connection}</Metric>
            <Metric label="進行">{view.flow.kind}</Metric>
            <Metric label="FPS" level={perf ? lowLevel(perf.fps, FPS) : OpsLevel.Normal}>
              {perf?.fps ?? "-"}
            </Metric>
            <Metric label="1フレームの時間（平均 / 最大）">
              {perf?.frameAvgMs === undefined
                ? "-"
                : `${msText(perf.frameAvgMs)} / ${msText(perf.frameMaxMs)}`}
            </Metric>
            <Metric label="1フレームの処理">{msText(perf?.callbackAvgMs)}</Metric>
            <Metric label="物理演算の1ステップ">
              {/* 1ステップは 0.1 ms より短いことが多い */}
              {msText(perf?.stepAvgMs, 2)}
            </Metric>
          </dl>
        </section>
        <section>
          <h3>関節</h3>
          <div className="ops-joints">
            {JOINTS.map((joint) => (
              <JointCard key={joint} joint={joint} session={session} view={view} now={now} />
            ))}
          </div>
        </section>
      </aside>
      {/* 720px の高さに収まらないので、使用量とリンクは右下に分ける */}
      <aside className="ops-panel ops-panel--side" aria-label="Cloudflare">
        <UsageSection session={session} />
        <section>
          <h3>ダッシュボード</h3>
          <ul>
            {DASHBOARD_LINKS.map(({ label, url }) => (
              <li key={url}>
                <a href={url} target="_blank" rel="noopener noreferrer">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </section>
      </aside>
    </div>
  );
}
