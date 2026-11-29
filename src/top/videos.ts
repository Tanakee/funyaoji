// トップのページ（/）に出す動画。差し替えるときは、このファイルだけを直す（docs/screens.md の「トップ」）
//   - リポジトリに置くファイル：public/videos/ に置き、src に "/videos/<名前>" を書く。poster は最初に見せる静止画
//   - YouTube：type を "youtube" にし、id に動画の ID（URL の v= のあと）を書く。押すまで YouTube を読まない
//   - 静止画：type を "image" にし、ゲームの画面の静止画を出す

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

export const TOP_VIDEOS: { play: TopVideo; pv?: TopVideo } = {
  // 52秒・音なし・1280×720。手元で動かしたゲームを、スマホ4台の傾きをブラウザでまねて録った
  play: {
    label: "プレイ動画",
    caption: "4人がそろってからゴールまでと、やり直して座り込むまで。左下はスマホの画面",
    source: {
      type: "file",
      src: "/videos/play.mp4",
      poster: "/videos/play.webp",
      loop: true,
    },
  },
  // 44秒・音あり・1280×720。README の PV と同じもの。押すと音つきで流れる
  pv: {
    label: "紹介の動画",
    caption: "音声：VOICEVOX:ぞん子　音楽：天国と地獄（オッフェンバック）",
    source: { type: "file", src: "/videos/pv.mp4", poster: "/videos/pv.webp", loop: false },
  },
};

/** Topa'z の作品ページの URL。決まったら書く。空のあいだはリンクを出さない */
export const TOPAZ_URL = "";
