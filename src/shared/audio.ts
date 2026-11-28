const AUDIO_PREFIX = "/audio/";
const AUDIO_KEY_PATTERN = /^[a-z0-9-]+(\/[a-z0-9-]+)*\.mp3$/;

/** /audio/ の下の URL のパスから R2 のキーを取り出す。決まった形でなければ undefined。Worker と開発サーバーで同じキーだけを受け付けるため */
export function audioKey(path: string): string | undefined {
  if (!path.startsWith(AUDIO_PREFIX)) return undefined;
  const key = path.slice(AUDIO_PREFIX.length);
  return AUDIO_KEY_PATTERN.test(key) ? key : undefined;
}
