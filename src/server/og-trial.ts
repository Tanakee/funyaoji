// 試すためだけのコード（マージしない）。結果のカード（1200×630）にタイムを入れる画像を、要求のたびに作る2つの方法を、
// プレビュー（本番と同じ Cloudflare の無料プラン）で動かし、CPU 時間と Error 1102（CPU の上限）が出るかを測る。
//   GET /api/og-trial/takumi/<タイムのミリ秒>?format=png|jpeg … Takumi（wasm）が、HTML を Worker の中で画像にする
//   GET /api/og-trial/images/<タイムのミリ秒>?format=png|jpeg … Images の binding が、背景の画像にタイムの文字を重ねる
//   GET /api/og-trial/share/<タイムのミリ秒>?via=takumi|images … og:image が上のどちらかを指すページ。Discord や X に
//     貼って、カードにタイムが出るかを見る。人が開いたら /solo へ移る
// 背景は #309 の solo-goal の「??.??」を消した画像（public/og-trial/bg.png）。測るために、どちらもキャッシュしない
import { initSync, Renderer } from "@takumi-rs/wasm";
// workerd では、コンパイル済みの WebAssembly.Module を返す（Worker は実行中に wasm をコンパイルできない）
import takumiWasm from "@takumi-rs/wasm/auto";
import { Hono, type Context } from "hono";
import { formatTime } from "../screen/game/format.ts";
import { RANKING_MAX_TIME_MS } from "../shared/api.ts";

type TrialContext = Context<{ Bindings: Env }>;

/** 本番では返さない */
const PRODUCTION_HOST = "funyaoji.team-sweater.workers.dev";
const BG_PATH = "/og-trial/bg.png";
/** Dela Gothic One の Latin の subset（数字と「.」が入っている）。Takumi の wasm は WOFF を読めないので WOFF2 */
const FONT_PATH = "/og-trial/dela-gothic-one-latin-400.woff2";
const FONT_FAMILY = "Dela Gothic One";
/** 「??.??」を消した欄。文字は solo-goal と同じ大きさと色にする */
const TIME_BOX = { left: 225, top: 412, width: 230, height: 78 };
const TIME_COLOR = "#1f3a68";
const TIME_FONT_SIZE = 64;

// wasm の読み込みは起動のとき（グローバルスコープ）にして、要求ごとの CPU 時間に入れない
initSync({ module: takumiWasm });
const renderer = new Renderer();
/** フォントは isolate ごとに1回だけ登録する */
let fontRegistered: Promise<unknown> | undefined;

export const ogTrial = new Hono<{ Bindings: Env }>();

ogTrial.use(async (c, next) => {
  if (new URL(c.req.url).hostname === PRODUCTION_HOST) return c.notFound();
  await next();
});

ogTrial.get("/takumi/:time", async (c) => {
  const timeMs = parseTime(c.req.param("time"));
  if (timeMs === undefined) return c.notFound();
  const jpeg = c.req.query("format") === "jpeg";
  const [bg] = await Promise.all([
    assetBytes(c, BG_PATH),
    (fontRegistered ??= assetBytes(c, FONT_PATH).then((data) =>
      renderer.registerFont({ name: FONT_FAMILY, data, weight: 400 }),
    )),
  ]);
  const { left, top, width, height } = TIME_BOX;
  const html = `<div style="width:1200px;height:630px;display:flex;position:relative">
<img src="bg.png" style="position:absolute;left:0;top:0;width:1200px;height:630px" />
<div style="position:absolute;left:${left}px;top:${top}px;width:${width}px;height:${height}px;display:flex;align-items:center;justify-content:center;font-family:'${FONT_FAMILY}';font-size:${TIME_FONT_SIZE}px;letter-spacing:0.02em;color:${TIME_COLOR}">${formatTime(timeMs)}</div>
</div>`;
  const image = await renderer.render(html, {
    width: 1200,
    height: 630,
    images: [{ src: "bg.png", data: bg }],
    ...(jpeg ? { format: "jpeg", quality: 85 } : {}),
  });
  return new Response(image, { headers: imageHeaders(jpeg ? "image/jpeg" : "image/png") });
});

ogTrial.get("/images/:time", async (c) => {
  const timeMs = parseTime(c.req.param("time"));
  if (timeMs === undefined) return c.notFound();
  const jpeg = c.req.query("format") === "jpeg";
  const bg = await c.env.ASSETS.fetch(new URL(BG_PATH, c.req.url));
  if (!bg.ok || !bg.body) return c.text("背景の画像を読めない", 500);
  // フォントは URL で渡す。Images の側がプレビューの URL から取りにくる
  const text = c.env.IMAGES.text(formatTime(timeMs), {
    font: { url: new URL(FONT_PATH, c.req.url).href },
    size: TIME_FONT_SIZE,
    color: TIME_COLOR,
  });
  // 文字の幅を測る API が無いので、欄の左から少し入れた所に置く（ずれは見た目で確かめる）
  const result = await c.env.IMAGES.input(bg.body)
    .draw(text, { left: TIME_BOX.left + 12, top: TIME_BOX.top + 6 })
    .output(jpeg ? { format: "image/jpeg", quality: 85 } : { format: "image/png" });
  return result.response({ headers: { "Cache-Control": "no-store" } });
});

ogTrial.get("/share/:time", (c) => {
  const timeMs = parseTime(c.req.param("time"));
  if (timeMs === undefined) return c.notFound();
  const via = c.req.query("via") === "images" ? "images" : "takumi";
  const url = new URL(c.req.url);
  // タイムは整数に限っているので、そのまま HTML に入れてよい
  const image = `${url.origin}/api/og-trial/${via}/${timeMs}?format=jpeg`;
  const description = `ひとりでおじさんを操って「10m走・ノーマル」を${formatTime(timeMs)}秒で走りぬきました！あなたは何秒で走らせられる？`;
  return c.html(`<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8" />
<title>ふにゃおじ</title>
<meta property="og:type" content="website" />
<meta property="og:site_name" content="ふにゃおじ" />
<meta property="og:title" content="ふにゃおじ" />
<meta property="og:description" content="${description}" />
<meta property="og:url" content="${url.origin}${url.pathname}?via=${via}" />
<meta property="og:image" content="${image}" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:locale" content="ja_JP" />
<meta name="twitter:card" content="summary_large_image" />
<meta http-equiv="refresh" content="0;url=/solo" />
</head>
<body><a href="/solo">ふにゃおじ</a></body>
</html>`);
});

function parseTime(raw: string): number | undefined {
  const timeMs = Number(raw);
  return Number.isInteger(timeMs) && timeMs >= 0 && timeMs <= RANKING_MAX_TIME_MS
    ? timeMs
    : undefined;
}

async function assetBytes(c: TrialContext, path: string): Promise<Uint8Array> {
  const response = await c.env.ASSETS.fetch(new URL(path, c.req.url));
  if (!response.ok) throw new Error(`${path} を読めない（${response.status}）`);
  return new Uint8Array(await response.arrayBuffer());
}

function imageHeaders(contentType: string): HeadersInit {
  return { "Content-Type": contentType, "Cache-Control": "no-store" };
}
