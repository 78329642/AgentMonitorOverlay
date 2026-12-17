import type { BeginPreparation } from "./BotDesktop.js";
import { useLayoutEffect, useRef, useState } from "react";
import "./outsideVideo.css";

// A dropped address can contain a signed query, a login or a client-side access token.
export function outsideLink(raw: string): string {
  const text = raw.trim();
  if (!/^https?:\/\/[^/]/i.test(text) || /[\s\\\x00-\x1f\x7f]/.test(text)) return "";
  try {
    const url = new URL(text);
    return url.origin + url.pathname;
  } catch { return ""; }
}

type Props = { file: File; onFrame(file: File, seconds: number): void; onClose(): void; disabled: boolean; beginPreparation: BeginPreparation };

export function OutsideVideo({ file, onFrame, onClose, disabled, beginPreparation }: Props) {
  const player = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState("");
  useLayoutEffect(() => {
    const video = player.current!;
    const url = URL.createObjectURL(file);
    setFailed(false); setReady(false); setNotice("");
    video.src = url;
    return () => {
      video.pause();
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    };
  }, [file]);

  async function capture() {
    const video = player.current;
    if (disabled || !video || video.seeking || !video.videoWidth || !video.videoHeight || video.readyState < 2) return;
    video.pause();
    const source = video.src;
    const seconds = video.currentTime;
    const canvas = document.createElement("canvas");
    // Limit the transient bitmap and the PNG passed to the existing image attachment flow.
    const scale = Math.min(1, 1920 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const job = beginPreparation();
    if (!job) return;
    setNotice("");
    try {
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("No 2D context");
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const image = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
      // A close or replacement must also cancel an in-flight encode.
      if (!job.current() || video !== player.current || video.src !== source) return;
      if (!image?.size) throw new Error("Empty frame");
      const stamp = seconds.toFixed(3);
      onFrame(new File([image], "视频帧-" + stamp + "s.png", { type: "image/png" }), seconds);
      setNotice("已选取第 " + stamp + " 秒的画面。");
    } catch {
      if (video === player.current && video.src === source) setNotice("选帧失败，请换个位置再试。");
    } finally {
      job.finish();
    }
  }
  return <section className="outside-video" data-testid="outside-video">
    <div><b>98</b><strong title={file.name}>{file.name}</strong>
      <button type="button" className="btn-ghost small" aria-label="关闭视频预览" onClick={onClose}>关闭</button>
    </div>
    <video ref={player} aria-label="本地视频预览" hidden={failed} controls playsInline muted preload="auto" disablePictureInPicture
      onLoadedData={() => setReady(true)} onSeeking={() => setReady(false)} onSeeked={() => setReady(true)}
      onError={() => { setFailed(true); setReady(false); }} />
    {failed ? <p role="alert">无法预览，请检查文件或编码。也可用系统截图后粘贴画面。</p> :
      <><p>拖动进度条选画面，只把所选图片加入草稿。</p>
        <div><span role="status">{notice}</span>
          <button type="button" className="btn-ghost small" disabled={disabled || !ready} onClick={() => void capture()}>加入当前帧</button>
        </div></>}
  </section>;
}
