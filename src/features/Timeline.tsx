import {
  useRef,
  useState,
  useEffect,
  type CSSProperties,
  type PointerEvent,
} from "react";
import {
  LIMITS,
  timelineEnd,
  working,
  type Asset,
  type Clip,
  type Project,
  type Track,
} from "../domain/model";
import type { WorkbenchController } from "./controller";
import { formatTime } from "./hooks";
import { Waveform } from "./Waveform";
import { RenderToLibrary } from "./RenderToLibrary";
interface TimelineProps {
  project: Project;
  controller: WorkbenchController;
  position: number;
  playing: boolean;
  selected: string | null;
}
const colors: Record<string, string> = {
  sage: "#9fb9a9",
  sand: "#c0ad86",
  slate: "#9cabb6",
  rose: "#ba9d9b",
};
function ClipBlock({
  clip,
  asset,
  track,
  zoom,
  selected,
  controller,
}: {
  clip: Clip;
  asset: Asset;
  track: Track;
  zoom: number;
  selected: boolean;
  controller: WorkbenchController;
}) {
  const [preview, setPreview] = useState<Clip | null>(null);
  const drag = useRef<{
    x: number;
    mode: string;
    original: Clip;
    changed: boolean;
  } | null>(null);
  const current = preview ?? clip;
  const down = (e: PointerEvent, mode: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    controller.selectClip(clip.id);
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, mode, original: clip, changed: false };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const delta = Math.round(((e.clientX - d.x) / zoom) * 100) / 100;
    const c = d.original;
    let next = { ...c };
    if (d.mode === "move")
      next.startSec = Math.max(
        0,
        Math.min(LIMITS.projectSec - c.durationSec, c.startSec + delta),
      );
    if (d.mode === "left") {
      const change = Math.max(
        -Math.min(c.startSec, c.sourceOffsetSec),
        Math.min(c.durationSec - 0.02, delta),
      );
      next = {
        ...c,
        startSec: c.startSec + change,
        sourceOffsetSec: c.sourceOffsetSec + change,
        durationSec: c.durationSec - change,
      };
    }
    if (d.mode === "right")
      next.durationSec = Math.max(
        0.02,
        Math.min(
          asset.durationSec - c.sourceOffsetSec,
          LIMITS.projectSec - c.startSec,
          c.durationSec + delta,
        ),
      );
    d.changed = Math.abs(delta) > 0.01;
    setPreview(next);
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.changed && preview) {
      if (d.mode === "move")
        controller.run("timeline.moveClip", {
          clipId: clip.id,
          startSec: preview.startSec,
        });
      else
        controller.run("timeline.trimClip", {
          clipId: clip.id,
          startSec: preview.startSec,
          sourceOffsetSec: preview.sourceOffsetSec,
          durationSec: preview.durationSec,
        });
    }
    setPreview(null);
  };
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`片段 ${clip.name}`}
      aria-pressed={selected}
      className={`clip ${track.color} ${selected ? "selected" : ""}`}
      style={{
        left: current.startSec * zoom,
        width: Math.max(6, current.durationSec * zoom),
      }}
      onPointerDown={(e) => down(e, "move")}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        drag.current = null;
        setPreview(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") controller.selectClip(clip.id);
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          controller.run("timeline.moveClip", {
            clipId: clip.id,
            startSec: Math.max(
              0,
              clip.startSec + (e.key === "ArrowRight" ? 0.1 : -0.1),
            ),
          });
        }
      }}
    >
      <div className="clip-name">
        {clip.name.replace(/\.wav$/i, "")}
        <span>{current.durationSec.toFixed(2)}s</span>
      </div>
      <Waveform
        peaks={asset.peaks}
        color={colors[track.color]}
        offset={current.sourceOffsetSec}
        duration={current.durationSec}
        sourceDuration={asset.durationSec}
      />
      <span
        className="trim-handle left"
        aria-label="裁剪片段左边界"
        onPointerDown={(e) => down(e, "left")}
      />
      <span
        className="trim-handle right"
        aria-label="裁剪片段右边界"
        onPointerDown={(e) => down(e, "right")}
      />
    </div>
  );
}
function TrackGain({
  track,
  index,
  controller,
}: {
  track: Track;
  index: number;
  controller: WorkbenchController;
}) {
  const [draft, setDraft] = useState(track.gain);
  useEffect(() => {
    if (!controller.desktop || controller.state.saveStatus === "saved")
      setDraft(track.gain);
  }, [track.gain, controller, controller.state.saveStatus]);
  // The thumb is view state while its command is pending. Server state remains
  // authoritative and resets the control after commit or conflict refresh.
  return (
    <input
      aria-label={`音轨 ${index + 1} 音量`}
      type="range"
      min="0"
      max="2"
      step="0.01"
      value={draft}
      onChange={(e) => {
        const gain = Number(e.target.value);
        setDraft(gain);
        controller.run("track.setGain", { trackId: track.id, gain });
      }}
    />
  );
}
export function Timeline({
  project,
  controller,
  position,
  playing,
  selected,
}: TimelineProps) {
  const comp = working(project);
  const [zoom, setZoom] = useState(28);
  const duration = timelineEnd(comp);
  const width = Math.max(
    720,
    (Math.max(duration, comp.brief.targetSec, position) + 4) * zoom,
  );
  const tick = zoom < 24 ? 4 : zoom > 50 ? 1 : 2;
  const seek = (e: React.MouseEvent<HTMLDivElement>) =>
    void controller.seek(
      Math.max(
        0,
        (e.clientX - e.currentTarget.getBoundingClientRect().left) / zoom,
      ),
    );
  return (
    <section className="timeline-panel" aria-label="多轨时间轴">
      <div className="transport">
        <div className="transport-buttons">
          <button
            className={`play primary ${playing ? "on" : ""}`}
            aria-label={playing ? "暂停" : "播放"}
            onClick={() => void controller.playPause()}
          >
            {playing ? "Ⅱ" : "▶"}
          </button>
          <button
            aria-label="停止"
            onClick={() => {
              controller.stop();
            }}
          >
            ■
          </button>
          <button aria-label="回到开头" onClick={() => void controller.seek(0)}>
            Ⅰ◀
          </button>
        </div>
        <div className="time-readout">
          <output data-testid="playhead-time">{formatTime(position)}</output>
          <span>/ {formatTime(duration)}</span>
        </div>
        <div className="transport-edit">
          <button
            disabled={!selected}
            onClick={() =>
              selected &&
              controller.run("timeline.splitClip", {
                clipId: selected,
                atSec: position,
              })
            }
          >
            切分 <kbd>S</kbd>
          </button>
          <button
            disabled={!selected}
            onClick={() => {
              if (selected) {
                controller.run("timeline.deleteClip", { clipId: selected });
                controller.selectClip(null);
              }
            }}
          >
            删除
          </button>
          <button
            onClick={async () => {
              const id = await controller.run("track.add", {
                name: `音轨 ${comp.tracks.length + 1}`,
              });
              if (typeof id === "string") controller.selectTrack(id);
            }}
          >
            ＋ 音轨
          </button>
        </div>
        {controller.desktop && (
          <RenderToLibrary controller={controller} project={project} />
        )}
        <label className="zoom">
          缩放
          <input
            aria-label="时间轴缩放"
            type="range"
            min="12"
            max="100"
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
          />
        </label>
      </div>
      <div className="timeline-caption">
        <span>编排时间轴</span>
        <small>拖动片段移动 · 拖动两端裁剪 · 点击标尺定位</small>
        <span className="mono">秒 / SEC</span>
      </div>
      <div className="timeline-scroll">
        <div
          className="timeline-grid"
          style={
            {
              "--lane-width": `${width}px`,
              "--grid-size": `${tick * zoom}px`,
            } as CSSProperties
          }
        >
          <div className="ruler-row">
            <div className="track-ruler">
              {comp.tracks.length} 条音轨<span>统一音频时钟</span>
            </div>
            <div className="ruler" onClick={seek} data-testid="timeline-ruler">
              {Array.from(
                { length: Math.ceil(width / zoom / tick) },
                (_, i) => (
                  <span key={i} style={{ left: i * tick * zoom }}>
                    {formatTime(i * tick).slice(0, 5)}
                  </span>
                ),
              )}
              {comp.markers.map((m) => (
                <i
                  key={m.id}
                  className="marker"
                  style={{ left: m.timeSec * zoom }}
                  title={`${m.timeSec}s ${m.label}`}
                >
                  {m.label}
                </i>
              ))}
            </div>
          </div>
          <div className="track-area">
            <div className="playhead" style={{ left: 184 + position * zoom }}>
              <span />
            </div>
            {comp.tracks.map((track, i) => (
              <div
                key={track.id}
                className={`track-row ${track.mute ? "muted" : ""}`}
              >
                <div
                  className={`track-header ${controller.state.selectedTrackId === track.id ? "active" : ""}`}
                  onClick={() => controller.selectTrack(track.id)}
                >
                  <div className="track-title">
                    <b className={`track-swatch ${track.color}`}>
                      {String(i + 1).padStart(2, "0")}
                    </b>
                    <input
                      aria-label={`音轨 ${i + 1} 名称`}
                      defaultValue={track.name}
                      key={track.id + track.name}
                      onBlur={(e) => {
                        if (e.target.value !== track.name)
                          controller.run("track.rename", {
                            trackId: track.id,
                            name: e.target.value,
                          });
                      }}
                    />
                  </div>
                  <div className="track-controls">
                    <button
                      aria-label={`音轨 ${i + 1} 静音`}
                      aria-pressed={track.mute}
                      className={track.mute ? "mute active" : ""}
                      onClick={() =>
                        controller.run("track.setMute", {
                          trackId: track.id,
                          mute: !track.mute,
                        })
                      }
                    >
                      M
                    </button>
                    <button
                      aria-label={`音轨 ${i + 1} 独奏`}
                      aria-pressed={track.solo}
                      className={track.solo ? "solo active" : ""}
                      onClick={() =>
                        controller.run("track.setSolo", {
                          trackId: track.id,
                          solo: !track.solo,
                        })
                      }
                    >
                      S
                    </button>
                    <TrackGain
                      key={project.activeBranchId + track.id}
                      track={track}
                      index={i}
                      controller={controller}
                    />
                    <span className="mono">
                      {Math.round(track.gain * 100)}%
                    </span>
                  </div>
                </div>
                <div
                  className="lane"
                  data-trackid={track.id}
                  onClick={seek}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={async (e) => {
                    const libraryData = e.dataTransfer.getData(
                      "application/x-shengxu-library",
                    );
                    if (libraryData && controller.desktop) {
                      e.preventDefault();
                      e.stopPropagation();
                      try {
                        const data = JSON.parse(libraryData);
                        await controller.addLibraryClip(
                          data.revision_id,
                          track.id,
                          Math.max(
                            0,
                            (e.clientX -
                              e.currentTarget.getBoundingClientRect().left) /
                              zoom,
                          ),
                          { start_sec: data.start_sec, end_sec: data.end_sec },
                        );
                      } catch (error) {
                        controller.report(error);
                      }
                      return;
                    }
                    const assetId = e.dataTransfer.getData(
                      "application/x-shengxu-asset",
                    );
                    if (assetId) {
                      e.preventDefault();
                      e.stopPropagation();
                      const id = await controller.run("timeline.addClip", {
                        trackId: track.id,
                        assetId,
                        startSec: Math.max(
                          0,
                          (e.clientX -
                            e.currentTarget.getBoundingClientRect().left) /
                            zoom,
                        ),
                      });
                      if (typeof id === "string") controller.selectClip(id);
                    }
                  }}
                >
                  {!track.clips.length && (
                    <span className="lane-empty">
                      从素材库拖入音频，或点击素材的 ＋
                    </span>
                  )}
                  {track.clips.map((c) => (
                    <ClipBlock
                      key={c.id}
                      clip={c}
                      asset={project.assets[c.assetId]}
                      track={track}
                      zoom={zoom}
                      selected={selected === c.id}
                      controller={controller}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="timeline-foot">
        <span>
          <i className={playing ? "status-dot live" : "status-dot"} />
          {playing ? "正在播放" : "就绪"}
        </span>
        <span>原始素材不可变 · 编辑仅修改片段引用</span>
        <span className="mono">48 kHz / WAV OUT</span>
      </div>
    </section>
  );
}
