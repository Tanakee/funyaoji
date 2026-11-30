import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { QrCode } from "./QrCode.tsx";
import {
  canShareNatively,
  parseShareVariant,
  shareText,
  shareUrl,
  xIntentUrl,
  type ShareInput,
} from "./share.ts";
import { TOUCH_QUERY, useMediaQuery } from "./soloPad.ts";

const shareVariant = parseShareVariant(location.search);

/** 結果の画面から投稿するときの入力。投稿の文の案は URL の `?share=` で決まる */
export function shareInput(input: Omit<ShareInput, "variant">): ShareInput {
  return { ...input, variant: shareVariant };
}

/**
 * X に投稿するリンク。指で触る端末では端末の共有の画面（Web Share API）を開き、使えないときと PC では、
 * X の投稿の画面を新しいタブで開く（ふつうのリンクなので、ポップアップのブロックに当たらない）
 */
export function ShareLink({
  input,
  className,
  native = true,
  label = "X に投稿",
}: {
  input: ShareInput;
  className?: string;
  /** false なら、端末の共有の画面を使わず、いつも X の投稿の画面を開く */
  native?: boolean;
  label?: string;
}) {
  const touch = useMediaQuery(TOUCH_QUERY);
  const href = xIntentUrl(input);
  return (
    <a
      className={className}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => {
        const data = { text: shareText(input), url: shareUrl(input.place) };
        if (!native || !canShareNatively(touch, data)) return;
        event.preventDefault();
        navigator.share(data).catch((error: unknown) => {
          // 共有の画面を閉じただけなら何もしない。使えなかったときは、X の投稿の画面を開く
          if (error instanceof DOMException && error.name === "AbortError") return;
          window.open(href, "_blank", "noopener,noreferrer");
        });
      }}
    >
      {label}
    </a>
  );
}

/**
 * スクリーン（会場の大きな画面）の投稿。運営の PC で X にログインしているとは限らないので、
 * 押すと QR コードを出し、プレイした人がスマホで読んで投稿できるようにする
 */
export function ShareDialogButton({ input }: { input: ShareInput }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  return (
    <>
      <button type="button" className="result-hint-share" onClick={() => setOpen(true)}>
        X に投稿
      </button>
      {/* ボタンは <p> の中にあり、<p> に <dialog> は入れられない。最前面に出るので、body に出す */}
      {createPortal(
        <dialog
          ref={dialog}
          className="share-dialog"
          aria-labelledby="share-dialog-title"
          onClose={() => setOpen(false)}
        >
          {open && (
            <>
              <h2 id="share-dialog-title">結果を X に投稿</h2>
              <div className="share-dialog-body">
                <QrCode text={xIntentUrl(input)} />
                <div>
                  <p className="share-dialog-note">スマホで QR を読むと、投稿の画面が開きます</p>
                  <p className="share-dialog-text">{shareText(input)}</p>
                </div>
              </div>
              <div className="share-dialog-actions">
                <ShareLink
                  input={input}
                  native={false}
                  label="この PC で投稿する"
                  className="share-dialog-link"
                />
                <button type="button" onClick={() => setOpen(false)}>
                  閉じる
                </button>
              </div>
            </>
          )}
        </dialog>,
        document.body,
      )}
    </>
  );
}
