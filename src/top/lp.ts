// トップのページ（/）の動画の枠と、Topa'z のリンクを埋める。動画は枠が見える所まで来てから読み込む
import { TOP_VIDEOS, TOPAZ_URL, type TopVideo } from "./videos.ts";

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

function fileVideo(frame: HTMLElement, src: string, poster: string, loop: boolean) {
  const video = document.createElement("video");
  video.poster = poster;
  video.preload = "none";
  video.playsInline = true;
  if (loop && !reducedMotion) {
    // 音なしのループは、見えている間だけ流す
    video.muted = true;
    video.loop = true;
    new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          if (!video.src) video.src = src;
          void video.play().catch(() => undefined);
        } else {
          video.pause();
        }
      },
      { threshold: 0.1 },
    ).observe(video);
  } else {
    video.controls = true;
    video.muted = loop;
    video.src = src;
  }
  frame.appendChild(video);
}

function youtubeVideo(frame: HTMLElement, id: string, label: string) {
  // 押すまで iframe を作らず、YouTube のサムネイルだけを出す
  const button = document.createElement("button");
  button.type = "button";
  button.className = "video-yt";
  button.setAttribute("aria-label", `${label}を再生する`);
  const thumb = document.createElement("img");
  thumb.src = `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg`;
  thumb.alt = "";
  thumb.loading = "lazy";
  button.appendChild(thumb);
  button.addEventListener("click", () => {
    const iframe = document.createElement("iframe");
    iframe.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0`;
    iframe.title = label;
    iframe.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    iframe.allowFullscreen = true;
    button.replaceWith(iframe);
  });
  frame.appendChild(button);
}

function stillImage(frame: HTMLElement, src: string, alt: string) {
  const img = document.createElement("img");
  img.src = src;
  img.alt = alt;
  img.loading = "lazy";
  frame.appendChild(img);
}

function fill(figure: HTMLElement, video: TopVideo) {
  const frame = figure.querySelector<HTMLElement>(".video-frame");
  const caption = figure.querySelector<HTMLElement>(".video-caption");
  if (!frame || !caption) return;
  const label = document.createElement("b");
  label.className = "video-label";
  label.textContent = video.label;
  caption.replaceChildren(label, document.createTextNode(video.caption));
  const { source } = video;
  if (source.type === "file") fileVideo(frame, source.src, source.poster, source.loop);
  else if (source.type === "youtube") youtubeVideo(frame, source.id, video.label);
  else stillImage(frame, source.src, source.alt);
}

// 書いていない動画（PV ができる前）の枠は、hidden のまま出さない
for (const figure of document.querySelectorAll<HTMLElement>("[data-video]")) {
  const key = figure.dataset.video;
  const video = key === "play" || key === "pv" ? TOP_VIDEOS[key] : undefined;
  if (!video) continue;
  fill(figure, video);
  figure.hidden = false;
}

if (TOPAZ_URL) {
  const item = document.querySelector<HTMLElement>('[data-link="topaz"]');
  const link = item?.querySelector("a");
  if (item && link) {
    link.href = TOPAZ_URL;
    item.hidden = false;
  }
}
