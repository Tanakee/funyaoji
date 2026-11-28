const AUDIO_PREFIX = "/audio/";
const AUDIO_KEY_PATTERN = /^[a-z0-9-]+(\/[a-z0-9-]+)*\.mp3$/;

/** Worker と開発サーバーで同じ形式のキーだけを受け付ける。 */
export function audioKey(path: string): string | undefined {
  if (!path.startsWith(AUDIO_PREFIX)) return undefined;
  const key = path.slice(AUDIO_PREFIX.length);
  return AUDIO_KEY_PATTERN.test(key) ? key : undefined;
}
