// audio-assets/ の音のファイルを、同じキーで Workers KV に上げる（docs/cloudflare.md の「音のファイル」）。
// ETag を中身から計算し、メタデータに入れる。Worker はそれを ETag として返す（src/server/audio.ts）。
// 使い方：node scripts/upload-audio.ts --namespace-id <ID> [--local] [--dry-run]
//   --local   本物のアカウントではなく、ローカルのシミュレーション（.cloudflare/state）に上げる
//   --dry-run 上げずに、流すコマンドを表示する
import { spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { parseArgs } from "node:util";
import { audioEtag, audioKey, type AudioMetadata } from "../src/shared/audio.ts";

const ASSETS_DIR = "audio-assets";

const { values } = parseArgs({
  options: {
    "namespace-id": { type: "string" },
    local: { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
  },
});
const namespaceId = values["namespace-id"];
if (namespaceId === undefined) {
  console.error("--namespace-id に、KV の namespace の ID を渡してください");
  process.exit(1);
}

const files = (await readdir(ASSETS_DIR, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name))
  .sort();
if (files.length === 0) {
  console.error(`${ASSETS_DIR}/ にファイルがありません`);
  process.exit(1);
}

for (const file of files) {
  const key = relative(ASSETS_DIR, file).split(sep).join("/");
  if (audioKey(`/audio/${key}`) === undefined) {
    console.error(
      `${file} はキーの形（src/shared/audio.ts の audioKey）に合わないので、飛ばします`,
    );
    continue;
  }
  const metadata: AudioMetadata = { etag: await audioEtag(new Uint8Array(await readFile(file))) };
  const args = ["--no-install", "cf", "kv", "keys", "put", key, "--namespace-id", namespaceId];
  args.push("--file", file, "--metadata", JSON.stringify(metadata));
  if (values.local) args.push("--local");
  if (values["dry-run"]) {
    console.log(
      ["npx", ...args.map((arg) => (/^[\w./-]+$/.test(arg) ? arg : `'${arg}'`))].join(" "),
    );
    continue;
  }
  console.log(`${key} を上げます`);
  const result = spawnSync("npx", args, { stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
