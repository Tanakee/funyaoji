# 開発する人へ

## ドキュメント

| ドキュメント | 内容 |
|---|---|
| [企画書](product.md) | コンセプト・ターゲットと利用シーン・コア体験・ゲームルール・テーマ「ito」との関連・スコープ・デモ |
| [設計](design.md) | システム構成・技術スタックと選定理由・ディレクトリ構成・完成の定義・決定の記録 |
| [API](api.md) | エンドポイント・メッセージのフィールドと例・設計方針 |
| [ゲームの進行](game.md) | 状態の遷移・操作・プレイの終了・モード・操作方法・距離・関節の入力・ランキング・スクリーンの音・ルームの作り直し |
| [画面](screens.md) | 画面の一覧・全画面に共通の決まり（糸・色・フォント・背景）・障害物とおじさんの絵・ロビーと結果の組み立て・ゴールと転倒の瞬間・絵へのリンク |
| [開発の進め方](development.md) | タスク（Issue の作り方・ラベル）・ブランチ・コミット・プルリクエスト・レビュー |
| [Cloudflare の注意点](cloudflare.md) | 参照先・デプロイ・アカウントのロール・上限・音のファイル・データや URL に影響する変更 |
| [強化学習](ml.md) | 目的・理論値の定義・問題の定義（行動・観測・報酬・終わり方）・物理とのつなぎ方・学習の方法 |
| [発表の日の手順書](runbook.md) | 前日まで・当日の朝・発表の最中に見るログ・困ったときの対処とバージョンの戻し方 |
| [AGENTS.md](../AGENTS.md) | AI に開発させるときの決まり |

## 動かし方

Node.js 24（24.22 以上）と npm を使う。

```sh
npm install
npm run dev
```

開発サーバーが動き、ターミナルに URL（`http://localhost:5173/`）が表示される。サーバー（Hono と Durable Objects）も同じコマンドでローカルで動く。

| URL | ページ |
|---|---|
| `/` | トップのページ。PC では遊び方の3コマと「スクリーンを開く」（`/screen` へ）、スマホでは「ルームコードを入れる」（`/play` へ）を出す |
| `/screen` | スクリーンのページ。開くとルームを作って WebSocket で接続し、「はじめる」を押すとロビーになって、スマホ用の QR コードとルームコードを表示する。切れたら、同じルームに自動でつなぎ直す（[API](api.md) の「つなぎ直し」） |
| `/screen?debug` | デバッグの表示とキーを足したスクリーンのページ。右下の「デバッグ」に、関節ごとに最後に受信した `tilt` と遅延を出す。ほかに出るものは[画面](screens.md)の「デバッグの表示」 |
| `/screen?outcome=goal` | 結果画面のモック。`outcome` を `fell`・`sat`・`disconnected` にすると、転倒・座り込み・切断を出す。ルームは作らない。ほかのクエリは[画面](screens.md)の「結果（S7）」 |
| `/play` | スマホのページ |

| エンドポイント | 内容 |
|---|---|
| `GET /api/ping` | Durable Objects が数えた、呼ばれた回数を返す |
| `POST /api/rooms` | ルームを作り、ルームコードを返す |
| `GET /api/rooms/<ルームコード>` | ルームがあるかを確かめる |
| `GET /api/rooms/<ルームコード>/ws?role=screen` または `role=phone` | WebSocket で接続する（[API](api.md)） |
| `POST /api/rankings`・`GET /api/rankings` | ランキングに保存する・上位を取得する（[API](api.md)） |
| `GET /audio/<キー>` | スクリーンの音のファイルを返す（[Cloudflare の注意点](cloudflare.md) の「音のファイル」） |

ローカルの Durable Objects のデータは、Local Explorer（`http://localhost:5173/cdn-cgi/local/explorer`）で見られる。

スマホのページが無くても、スクリプトをスマホの代わりにつなげる。`/screen` で「はじめる」を押して表示されたルームコードを渡すと、`role=phone` で接続し、`tilt` を毎秒30回送り続ける。`ping` には、共通のクライアントが `pong` を返す。`ping`・`pong` とハートビート以外の受信したメッセージを表示し、Ctrl+C ですべての台を閉じてから止まる。台ごとにランダムな ID（`client`）を付けてつなぎ、切れたらスマホのページと同じようにつなぎ直す。満員かプレイ中の台は、スマホのページと同じように、つないだまま参加列で待つ（`queued`）。席が空けば、同じ接続に `joined` が届く。どれかの台が、ルームが無くて断られた（`no-room`）か、一度もつながらなかったときは、終了コード 1 で終わる。

```sh
node scripts/fake-phone.ts <ルームコード>
node scripts/fake-phone.ts <ルームコード> --phones 4 --url http://localhost:5173
```

`--phones` はつなぐ台数（省くと1台）、`--url` は開発サーバーの URL（省くと `http://localhost:5173`）。

| コマンド | 内容 |
|---|---|
| `npm run dev` | 開発サーバーを動かす |
| `npm run build` | 本番用にビルドする（`.cloudflare/output/` に出力する） |
| `npm run preview` | ビルドした結果をローカルで開く。先に `npm run build` を実行する。`npm run check` はビルドの出力を消すので、そのあとはビルドし直す |
| `npm run check` | フォーマット・lint・型の検査とテストを順に実行する。PR の CI も同じコマンドを実行する |
| `npm test` | テストだけを1回実行する |
| `npx vp check --fix` | フォーマットと lint の指摘のうち、直せるものを直す |

テストのファイルは `*.test.ts`。サーバーのテスト（`src/server/` の `*.test.ts`）と、サーバーにつなぐほかのテスト（`*.server.test.ts`）は、テストの前に開発サーバーを空いているポートで立て、HTTP と WebSocket でつないで確かめる。開発サーバーは `src/server/test-setup.ts` が立て、テストが終わると止める。Durable Objects のデータはファイルに残さない。`npm run dev` の開発サーバーとは別に動くので、止めなくてよい。

型の検査は2つに分ける。ブラウザと Worker で動くファイルは `tsconfig.app.json` で、Node.js で動くファイル（`vite.config.ts` と、テストの準備の `src/server/test-setup.ts`・`src/server/test-server.ts` と、`scripts/`）は `tsconfig.node.json` で検査する。ブラウザと Worker のコードでは、Node.js の型（`process` など）を使えない。`npm run check` は両方を検査する。`tsconfig.json` は、エディタのために2つを参照するだけ。

ツールは [Vite+](https://viteplus.dev/guide/)（`vp`）を使う。`vp` はプロジェクトに入っているので、別にインストールしなくてよい。

Worker の名前と Durable Objects は `cloudflare.config.ts` に書く。CLI の `cf` もプロジェクトに入っている（`npx cf`）。

## 環境とデプロイ

| 環境 | URL | 更新のきっかけ |
|---|---|---|
| ローカル | `http://localhost:5173/` | `npm run dev` |
| プレビュー | `https://<ブランチ名>-funyaoji.team-sweater.workers.dev/` | PR を出す・更新する。PR を閉じると消える |
| 本番 | `https://funyaoji.team-sweater.workers.dev/` | `main` にマージする |

プレビューの URL は、PR のコメントに表示される。ブランチ名の `/` は `-` に置き換わる。デプロイの決まりと上限は [Cloudflare の注意点](cloudflare.md) にある。
