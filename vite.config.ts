import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { readFile } from "node:fs/promises";
import { defineConfig, type Plugin } from "vite-plus";
import { AUDIO_CONTENT_TYPE, audioKey } from "./src/shared/audio.ts";

function localAudio(): Plugin {
  return {
    name: "local-audio",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.method !== "GET" && req.method !== "HEAD") return next();
        const key = audioKey(req.url?.split("?", 1)[0] ?? "");
        if (!key) return next();
        // audio-assets/ は Workers KV と同じキーで素材を置く、git に入れないフォルダー（docs/cloudflare.md の「音のファイル」）
        const file = await readFile(new URL(`./audio-assets/${key}`, import.meta.url)).catch(
          () => undefined,
        );
        if (!file) return next();
        res.setHeader("Content-Type", AUDIO_CONTENT_TYPE);
        res.setHeader("Content-Length", file.length);
        res.end(req.method === "HEAD" ? undefined : file);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localAudio(), cloudflare()],
  environments: {
    client: {
      build: {
        rolldownOptions: {
          input: ["index.html", "screen.html", "play.html", "solo.html"],
        },
      },
    },
  },
  test: {
    projects: [
      // サーバーにつながないテスト。src/ のどこに置いても実行する
      {
        test: {
          name: "unit",
          include: ["src/**/*.test.ts"],
          exclude: ["src/server/**", "src/**/*.server.test.ts"],
        },
      },
      {
        // サーバーにつなぐテスト（src/server/ のテストと *.server.test.ts）のときだけ、開発サーバーを立てる
        test: {
          name: "server",
          include: ["src/server/**/*.test.ts", "src/**/*.server.test.ts"],
          globalSetup: ["src/server/test-setup.ts"],
        },
      },
    ],
  },
  fmt: {
    // 理論値の記録（theory/<モード>.json）は学習の道具（ml/）が書き出す。数の列なので、1行のままにする
    ignorePatterns: ["**/*.md", ".github/**", "src/screen/game/ai/theory/*.json"],
  },
  lint: {
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
});
