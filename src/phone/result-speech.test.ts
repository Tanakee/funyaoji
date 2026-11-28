import { describe, expect, it } from "vite-plus/test";
import { SPEECH_LINES } from "../shared/speech-lines.ts";
import { resultSpeech } from "./result-speech.ts";

describe("スマホの結果のセリフ", () => {
  it("ゴールのタイムをミリ秒のまま使う", () => {
    expect(resultSpeech({ outcome: "goal", distanceM: 10, timeMs: 1235 })).toBe(
      SPEECH_LINES.goal[1],
    );
  });

  it("転倒した距離を10倍して丸める", () => {
    expect(resultSpeech({ outcome: "fell", distanceM: 0.86 })).toBe(SPEECH_LINES.fell[1]);
    expect(resultSpeech({ outcome: "fell", distanceM: -0.1 })).toBe(SPEECH_LINES.fell[7]);
  });

  it("切断ではセリフを出さない", () => {
    expect(resultSpeech({ outcome: "disconnected", distanceM: 2 })).toBeUndefined();
  });
});
