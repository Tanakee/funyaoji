# 運用の手順書

公開している本番を動かすときの手順をまとめる。ランキングを空にする・記録を消す、ログの見方、困ったときの対処とバージョンの戻し方。仕様は [API](api.md)・[ゲームの進行](game.md)、デプロイと上限は [Cloudflare の注意点](cloudflare.md) にある。

## URL

| 用途 | URL |
|---|---|
| トップ（本番。PC で開くと出る「スクリーンを開く」から、スクリーンのページに進む） | https://funyaoji.team-sweater.workers.dev/ |
| スクリーン（本番） | https://funyaoji.team-sweater.workers.dev/screen |
| ひとりで遊ぶ（本番） | https://funyaoji.team-sweater.workers.dev/solo |
| スマホ | スクリーンに出る QR コード（スマホ用の URL） |
| ダッシュボード | Cloudflare のダッシュボード（アカウントは `team-sweater`）。ログと使用量を見る |

- スクリーンのページを開くと、新しいルームを作る。開き直すと別のルームになり、スマホは QR コードを読み直す
- 1日の上限は、本番とプレビューの合計で数える。1日の区切りは日本時間の朝 9 時（UTC の 0 時）
- デプロイのあとは、開いているスクリーンのタブとスマホのページを読み込み直す。前の版のページは、新しい版のサーバーとメッセージの形が合わないことがある。スクリーンのトークン（Issue #302）を入れる前に作ったルームは、ルームコードだけで別の画面がスクリーンを置き換えられるので、読み込み直して新しいルームにする

## ランキングを空にする

ランキングを空にするときは、シーズンを変える（[設計](design.md) の「ランキング」）。

1. `src/server/ranking.ts` の `RANKING_SEASON` を、本番でまだ使っていない値（その日の日付の `"2026-11-30"` など）に変える PR を出し、マージする。前に使った値に戻すと、そのときの記録がまた見える
2. マージしてできた `main` のコミットで、CI と本番のデプロイが通ったことを確かめる。下の2つが、どちらも success になるまで待つ

   ```sh
   git fetch origin && sha=$(git rev-parse origin/main)
   gh run list --commit "$sha" --workflow ci.yml
   gh run list --commit "$sha" --workflow deploy.yml
   ```

3. その Deploy のログ（`gh run view <Deploy の run ID> --log`）に出る `Current Version ID` が、`npx cf workers deployments list --worker funyaoji` の先頭（100% で動いているもの）のバージョンと同じかを確かめ、その ID を控える。これより前のバージョンには戻さない（下の「バージョンを戻す」）
4. ランキングが空なのを確かめる

```sh
for mode in normal hard obstacle station; do for input in tilt camera; do
  curl --fail --show-error "https://funyaoji.team-sweater.workers.dev/api/rankings?mode=$mode&input=$input"; echo
done; done
# 8行とも {"mode":"normal","input":"tilt","rankings":[]} のように rankings が空なら空
```

- 前のシーズンの記録は消えずに、前の名前の Durable Object に残る。値を戻せば、また見える

## ログを見る

手元でログを流す。

```sh
npx cf observability tail --worker funyaoji
```

- 1人が流せるのは、1つの Worker につき1本だけ
- 残るのは、サーバーが書いた出来事と例外だけ。`tilt` と `pong` ではログが出ない（[設計](design.md) の「ログ」）
- ログは `{ roomCode, event, ... }` の形。ルームコードで見分ける
- 捕まえていない例外は、`event` の無い別の形のログで出る
- スクリーンの PC で `D` キーを押すと、運営の表示が開く。関節のカードに ▲ か ✕ が出たら、その関節のスマホの電波と低電力モードを見る。右下に、Cloudflare の使用量の見積もり（このブラウザで今日使った分）と、ダッシュボードへのリンクがある。見積もりにはほかの PC とプレビューの分が入らないので、上限が気になったらリンクからダッシュボードを開く

見るログ：

| `event` | 意味 | 見たらどうするか |
|---|---|---|
| `connected` | 接続した。スマホなら `joint`（関節）と、`returning`（予約か置き換えで関節を取り戻したか）が付く | 4台そろうまで待つ |
| `rejected` | 参加を断った。`reason` は `no-room`（ルームが無い）か `not-owner`（スクリーンとしてつないだが、ルームを作ったスクリーンのトークンが合わない） | `no-room` なら下の「スマホがつながらない」。`not-owner` は、ルームコードを知るだけの別の画面がスクリーンとしてつなごうとしたときに出る。本物のスクリーンは影響を受けない |
| `queued` | 満員かプレイ中なので、スマホを参加列に並べた。`reason` が `full`・`playing` | 席が空けば、並んだ順に `connected` が出る |
| `queue-reserved` | 列に並んでいて切れたスマホの位置を、60秒とっておいた | 60秒以内に戻れば、元の位置に戻る |
| `spectating` | スマホを野次専門として受け付けた。参加列から移ったときは `fromQueue: true` が付く | 何もしない。席が空いても入らない |
| `closed` | 接続が閉じた。`code` が close コード | 下の表 |
| `timeout` | ハートビートもメッセージも15秒届かなかったので閉じた。相手から close が返ったときだけ、そのあと `closed` の `4002` が出る（画面のロックや電波切れでは返らないので出ない）。`pending: true` が付いていれば、スクリーンとしてつないだが15秒たっても `auth` が届かなかった接続で、本物のスクリーンではない | その台の画面のロック・電波を確かめる。つなぎ直しを待つ。`pending: true` なら何もしない |
| `reserved` | 切れたスマホの関節を10秒とっておいた | 10秒以内に戻れば、同じ関節に戻る |
| `replaced` | 同じスクリーンか、同じ ID のスマホの新しい接続に置き換えた | 同じ画面が自分でつなぎ直したときにも出る（クライアントは10秒で切れたと見なし、サーバーが閉じるのは15秒なので、回線が10〜15秒止まると起きる。回線を替えたときも）。スマホなら `returning: true` も付く。別の画面がスクリーンを置き換えられるのは、トークンの無いルーム（Issue #302 より前に作ったルーム）だけ |
| `phase` | スクリーンが送った状態（`lobby`・`playing`・`result`） | 進行の確認 |
| `error` | WebSocket のエラー（`webSocketError` が書く） | 内容を控える。続くなら下の「本番で問題が起きた」 |

`closed` の close コード（[API](api.md)）：

| コード | 意味 |
|---|---|
| `4000` | 新しい接続に置き換えた（スクリーン、または同じ ID のスマホ）。つなぎ直さない |
| `4001` | 参加を断った（`rejected`（`no-room` か `not-owner`）のあと） |
| `4002` | ハートビートもメッセージも15秒届かなかった。または、スクリーンとしてつないで15秒たっても `auth` が届かなかった。クライアントはつなぎ直す |
| そのほか | ページを閉じた・回線が切れたなど。クライアントはつなぎ直す |

## 困ったとき

| 症状 | 原因の候補 | やること |
|---|---|---|
| 本番で問題が起きた（ページが開かない、`error` や例外が続く） | 直前のデプロイの不具合 | 前のバージョンに戻す（下の「バージョンを戻す」）。ランキングを空にしたあとは、同じシーズンのバージョン（上の「ランキングを空にする」で控えた ID か、それより後のもの）にだけ戻す。そういうバージョンが無いときは、戻さずに直したものをデプロイする。戻したら、スクリーンとスマホで遊べるかを確かめる |
| スマホが順番待ちのまま（`queued` の `full`） | 4つの関節が、接続中のスマホか予約で埋まっている。切れたスマホの関節は10秒予約される | 余分な台が入っていないかを、スクリーンの運営の表示（`D` キー）の関節のカードで見る。スマホは順番待ちの画面のまま待ち、席が空けば並んだ順に入る |
| スマホが順番待ちのまま（`queued` の `playing`） | プレイ中は、新しいスマホを席に入れない | 結果になるのを待つ。席が空いていれば、並んだ順にすぐ入る |
| スマホがつながらない（`no-room`） | スクリーンを開き直して、別のルームになった。または、誰も接続しないまま10分たち、ルームが消えた | 今のスクリーンに出ている QR コードを読み直す |
| スマホがつながらない（理由が出ない） | 回線 | 回線を確かめる。ページを開き直す |
| スマホに「傾きの読み取りが許可されていません」 | 許可の画面で「許可しない」を押した。iPhone はブラウザを開き直すまで、もう一度は許可の画面を出さない | 画面に出る手順どおり、ブラウザを終了して開き直し、QR コードを読み直して「許可」を押す |
| 動きがカクつく・反応が遅い | スマホの低電力モード（iPhone では `tilt` の送信が毎秒約30回から約16回に落ちる）。回線が遠い拠点につながっている | 低電力モードを OFF にしてもらう。スクリーンの運営の表示（`D` キー）の、関節のカードの「受信」「遅延（最新 / 中央値）」を見る。`https://funyaoji.team-sweater.workers.dev/cdn-cgi/trace` の `colo` が `NRT`（東京）・`KIX`（大阪）でなければ、日本の拠点につながる回線に替える（[設計](design.md) の「ルームの場所」） |
| スクリーンが切れた（「切れたので、つなぎ直しています」） | 回線の途切れ | 待つ。同じルームに自動でつなぎ直す。プレイ中だったときは、ロビーに戻る。ページを開き直すと新しいルームになり、全員が QR コードを読み直すことになるので、つなぎ直せないときだけ開き直す |
| スクリーンが「切れた（close コード 4000）」 | トークンの無いルーム（Issue #302 より前に作ったルーム）に、別の画面がスクリーンとしてつないだ | スクリーンを読み込み直して、新しいルームにする |
| 1日の上限に届いた | Durable Objects のリクエストが上限を超えた。ルームの作成・接続・メッセージの中継が、どれもルームの Durable Object を通るので、遊べなくなる | 日本時間の朝 9 時まで戻らない。対策の候補は [Cloudflare の注意点](cloudflare.md) の「足りないときの対策」にある |
| ランキングに不適切な名前が載った | 使えない言葉の一覧（[設計](design.md) の「ランキング」）をすり抜けた | 下の「ランキングの記録を1件消す」で、その記録だけを消す |
| ログが出なくなった | ログ（Workers Logs）の1日の上限に届いた。ゲームは動く | ゲームは続ける。あとから調べられないので、気づいたことを手で控える |

### ランキングの記録を1件消す

不適切な名前が、使えない言葉の一覧（[設計](design.md) の「ランキング」）をすり抜けてランキングに載ったとき、その記録だけを消す。ランキングの Durable Object の SQLite を、ダッシュボードの [Data Studio](https://developers.cloudflare.com/durable-objects/observability/data-studio/) で直接書き換える。

- Worker `funyaoji` に Editor 以上の権限を持つ人がする（Data Studio の権限）
- 消した記録は戻せない。ランキングは、消した記録の下の順位が1つずつ上がる
- Data Studio の問い合わせは、ふつうの使用量に数える（リクエスト・読み込み行・書き込み行）。消す前に確かめる `SELECT` と、消す `DELETE` で、数えるのは数回分
- 手順3〜4の画面の操作は、公式のドキュメントをもとに書いた。画面ごとの細かい手順は公式のドキュメントに無く、まだ実際には試していない

1. ランキングの画面か `GET /api/rankings`（上の「ランキングを空にする」の `curl`）で、消す記録のモード・操作方法・チーム名・タイム（ミリ秒）を控える。`period` を省くと「全部」だけを返す。「全部」の1,000件から外れ、今日と今週にだけ残っている記録は、`&period=day` か `&period=week` を付けると出る
2. `src/server/ranking.ts` の `RANKING_SEASON` を見て、今の Durable Object の名前（`rankings-<シーズン>`）を確かめる。プレビューのランキングは、そのプレビューの Worker の Durable Object にある
3. Cloudflare のダッシュボードで、Durable Objects のページを開き、`Ranking` クラスの namespace を選んで、Data Studio を開く
4. Durable Object の識別子に、名前（unique name）として `rankings-<シーズン>` を指定して開く
5. Query で、消す記録の行を `SELECT` する。`id` が1つに決まるまで絞る

   ```sql
   SELECT id, mode, input, team_name, time_ms, created_at FROM rankings
   WHERE mode = 'normal' AND input = 'tilt' AND team_name = '<控えたチーム名>' AND time_ms = <控えたタイム>;
   ```

6. 行が1つで、控えた記録と同じことを確かめてから、その `id` だけを消す。`WHERE` を付けずに流さない

   ```sql
   DELETE FROM rankings WHERE id = <手順5の id>;
   ```

7. 手順5の `SELECT` をもう一度流して0行になったことと、`GET /api/rankings` の今日・今週・全部（`period` の `day`・`week`・`all`）からその記録が消えたことを確かめる

- 表の列の定義は `src/server/ranking-table.ts`
- 同じチーム名・同じタイムの行が複数あるときは、`created_at` で見分けて1件ずつ消す

ひとりで遊ぶページの記録は、同じ Durable Object の別の表（`solo_rankings`）にある。入力の記録（`solo_inputs`）も一緒に消す。

1. ひとりで遊ぶページのランキングか `GET /api/solo/rankings?mode=<モード>&period=<期間>` で、消す記録のモード・名前・タイム（ミリ秒）を控える。期間は4人用の手順1と同じ
2. 上の手順2〜4と同じく、Data Studio で `rankings-<シーズン>` を開く
3. Query で、消す記録の行を `SELECT` する。`id` が1つに決まるまで絞る

   ```sql
   SELECT id, mode, name, time_ms, created_at FROM solo_rankings
   WHERE mode = 'normal' AND name = '<控えた名前>' AND time_ms = <控えたタイム>;
   ```

4. 行が1つで、控えた記録と同じことを確かめてから、その `id` の入力の記録と記録を消す。`WHERE` を付けずに流さない

   ```sql
   DELETE FROM solo_inputs WHERE ranking_id = <手順3の id>;
   DELETE FROM solo_rankings WHERE id = <手順3の id>;
   ```

5. 手順3の `SELECT` をもう一度流して0行になったことと、`GET /api/solo/rankings` からその記録が消えたことを確かめる

### バージョンを戻す

戻せるのは、Super Administrator か Workers Platform Admin のロールを持つ人だけ。手順の詳しいところは [Rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) にある。

ダッシュボードで戻す：Workers & Pages → `funyaoji` → Deployments で、戻したいバージョンを選んで戻す。

`cf` で戻す：

```sh
# 今のデプロイ（一覧の先頭が、今動いているもの）と、バージョンの一覧を見る
npx cf workers deployments list --worker funyaoji
npx cf workers versions list --worker funyaoji

# 戻したいバージョンを、100% で動かす
npx cf workers deployments create --worker funyaoji --strategy percentage \
  --versions '[{"version_id":"<戻したいバージョンの ID>","percentage":100}]'
```

- Durable Objects のクラスを足した・消したバージョンをまたいでは、前のバージョンに戻せない
- ランキングを空にしたあとは、そのデプロイ（上の「ランキングを空にする」で控えた ID）以降のバージョンにだけ戻す。それより前に戻すと、前のシーズンに戻り、そのあとに保存した記録が見えなくなる
- 戻すと、本番の内容が `main` とずれる。直した変更を `main` に入れると、また最新の `main` がデプロイされる
- GitHub Actions が使えないときだけ、ローカルからデプロイする（`npx cf deploy`）。コミットしていない変更も本番に出るので、`main` と同じ状態で行う
