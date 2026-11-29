// トップのページ（/）に出す動画。差し替えるときは、このファイルだけを直す（docs/screens.md の「トップ」）
//   - リポジトリに置くファイル：public/videos/ に置き、src に "/videos/<名前>" を書く。poster は最初に見せる静止画
//   - YouTube：type を "youtube" にし、id に動画の ID（URL の v= のあと）を書く。押すまで YouTube を読まない
//   - 動画がまだ無いとき：type を "image" にし、ゲームの画面の静止画を出す

export type TopVideoSource =
  | {
      type: "file";
      src: string;
      poster: string;
      /** 音なしで、見える間だけ繰り返す。音のある PV は false にし、押すと再生する */
      loop: boolean;
    }
  | { type: "youtube"; id: string }
  | { type: "image"; src: string; alt: string };

export interface TopVideo {
  /** 枠の上に出す名前 */
  label: string;
  /** 枠の下に出す一言 */
  caption: string;
  source: TopVideoSource;
}

export const TOP_VIDEOS = {
  // 仮：開発サーバーで、お手本の歩き（src/screen/game/demo.ts）で 10m走を走らせて録った 6.5 秒
  play: {
    label: "プレイ動画",
    caption: "お手本の歩きで 10m走を走るところ（仮。4人で遊んだ動画に差し替える）",
    source: {
      type: "file",
      src: "/videos/play-sample.mp4",
      poster: "/videos/play-sample.webp",
      loop: true,
    },
  },
  // 仮：PV ができるまで、結果の画面（/screen?outcome=goal）の静止画を出す
  pv: {
    label: "紹介の動画",
    caption: "ゴールすると、賞状とタイムが出る",
    source: {
      type: "image",
      src: "/videos/result-goal.webp",
      alt: "ゴールしたあとの画面。賞状にタイム 14秒26 と、ランキング",
    },
  },
} satisfies Record<string, TopVideo>;

/** Topa'z の作品ページの URL。決まったら書く。空のあいだはリンクを出さない */
export const TOPAZ_URL = "";
