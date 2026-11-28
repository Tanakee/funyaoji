import type { ScreenView } from "./session.ts";

/** デバッグ中に、やり直しのキーを案内する */
export function RestartHint({ view }: { view: ScreenView }) {
  const { kind } = view.flow;
  if (!view.debug.enabled || (kind !== "countdown" && kind !== "playing" && kind !== "finish"))
    return null;
  return (
    <p className="restart-hint">
      <kbd>R</kbd>やり直す
    </p>
  );
}
