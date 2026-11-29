import { useId } from "react";
import { LobbySettings } from "./LobbySettings.tsx";
import type { ScreenSession, ScreenView } from "./session.ts";
import { SoundSettings } from "./SoundSettings.tsx";

/**
 * 「はじめる」の画面（S1）の「はじめる前に」の札。運営のメニューと同じ音量と操作方法の欄を、メニューを開かずに出す。
 * ?gate=b では出さず、右下のボタンから同じメニューを開く
 */
export function StartSettings({ session, view }: { session: ScreenSession; view: ScreenView }) {
  const heading = useId();
  return (
    <section className="start-settings" aria-labelledby={heading}>
      <h2 id={heading}>はじめる前に</h2>
      <SoundSettings session={session} view={view} />
      <LobbySettings session={session} view={view} />
    </section>
  );
}
