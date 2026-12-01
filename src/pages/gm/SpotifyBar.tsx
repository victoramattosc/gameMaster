// Mini player (canto da tela) usado quando o Spotify do mestre está conectado.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePlaybackPosition } from "spotify/useSpotifyPlayer";
import type { NowPlaying, SpotifyControls } from "spotify/useSpotifyPlayer";
import { useIsMobile } from "hooks/useIsMobile";
import { IconClose, IconMinimize, IconMusic, IconNext, IconPause, IconPlay, IconPrevious, IconVolume } from "ui/Icons";
import styles from "./SpotifyBar.module.scss";

export function SpotifyBar({
  spotify,
  uri,
  mood,
  onClose,
  topRef,
  bottomRef,
}: {
  spotify: SpotifyControls;
  uri: string;
  mood: string;
  /** Fecha o player e para a música. */
  onClose(): void;
  /** O player não sobe acima deste elemento (cabeçalho)… */
  topRef?: React.RefObject<HTMLElement>;
  /** …nem desce abaixo deste (menu inferior do celular). */
  bottomRef?: React.RefObject<HTMLElement>;
}) {
  const { now, status, error, volume } = spotify;
  const ready = status === "ready";
  const playing = !!now && !now.paused;
  /** Volume para o qual voltar ao tirar o mudo. */
  const beforeMute = useRef(0.6);
  const isMobile = useIsMobile();
  const [minimized, setMinimized] = useState(false);
  // Recolher só existe em telas pequenas; ao alargar a janela o player volta aberto.
  const mini = isMobile && minimized;
  const drag = useDraggable(topRef, bottomRef, mini);

  function toggleMute() {
    if (volume > 0) {
      beforeMute.current = volume;
      spotify.setVolume(0);
    } else spotify.setVolume(beforeMute.current);
  }

  if (mini) {
    return (
      <button
        ref={drag.ref as React.RefObject<HTMLButtonElement>}
        type="button"
        className={`gm-btn ${styles.bubble} ${playing ? styles.bubbleOn : ""} ${drag.dragging ? styles.dragging : ""}`}
        style={{ transform: `translate(${drag.offset.x}px, ${drag.offset.y}px)` }}
        aria-label={now ? `Abrir player: ${now.name}` : "Abrir player de música"}
        title="Abrir player"
        onPointerDown={drag.startDrag}
        // Segurar e arrastar move o botão; só um toque (sem arrastar) reabre o player.
        onClick={() => !drag.moved() && setMinimized(false)}
      >
        <TimeRing now={now} />
        <IconMusic size={22} />
      </button>
    );
  }

  return (
    <div
      ref={drag.ref as React.RefObject<HTMLDivElement>}
      className={`${styles.bar} ${drag.dragging ? styles.dragging : ""}`}
      style={{ transform: `translate(${drag.offset.x}px, ${drag.offset.y}px)` }}
      role="group"
      aria-label="Player do Spotify"
      onPointerDown={drag.onPointerDown}
    >
      <div className={styles.top}>
        {now?.cover ? (
          <img className={styles.cover} src={now.cover} alt="" draggable={false} />
        ) : (
          <span className={styles.cover}><IconMusic size={22} /></span>
        )}
        <div className={styles.info}>
          {now ? (
            <a href={now.url} target="_blank" rel="noreferrer" className={styles.name} draggable={false}>{now.name}</a>
          ) : (
            <span className={styles.name}>{ready ? mood : "Conectando ao Spotify…"}</span>
          )}
          <span className={styles.sub}>{now ? now.artists : ready ? "Aperte o play para começar" : mood}</span>
        </div>
        <span className={styles.corner}>
          <span className={styles.brand} aria-hidden="true">Spotify</span>
          <span className={styles.actions}>
            {isMobile && (
              <button type="button" className="gm-btn" onClick={() => setMinimized(true)} aria-label="Recolher player" title="Recolher">
                <IconMinimize size={14} />
              </button>
            )}
            <button type="button" className="gm-btn" onClick={onClose} aria-label="Fechar player e parar a música" title="Fechar">
              <IconClose size={14} />
            </button>
          </span>
        </span>
      </div>

      <div className={styles.controls}>
        <div className={styles.buttons}>
          <button type="button" className="gm-btn" onClick={spotify.previous} disabled={!ready || !now} aria-label="Faixa anterior">
            <IconPrevious size={18} />
          </button>
          <button type="button" className={`gm-btn ${styles.play}`} onClick={() => spotify.toggle(uri)} disabled={!ready} aria-label={playing ? "Pausar" : "Tocar"}>
            {playing ? <IconPause size={18} /> : <IconPlay size={18} />}
          </button>
          <button type="button" className="gm-btn" onClick={spotify.next} disabled={!ready || !now} aria-label="Próxima faixa">
            <IconNext size={18} />
          </button>
        </div>
        <div className={styles.volume}>
          <button type="button" className="gm-btn" onClick={toggleMute} aria-label={volume > 0 ? "Silenciar" : "Ativar som"} title={volume > 0 ? "Silenciar" : "Ativar som"}>
            <IconVolume size={18} level={volume} />
          </button>
          <Slider value={volume} max={1} step={0.05} label="Volume" onChange={spotify.setVolume} />
        </div>
      </div>

      <Progress now={now} onSeek={spotify.seek} />
      {error && <div className={styles.error} role="alert">{error}</div>}
    </div>
  );
}

const OFFSET_KEY = "gm_spotify_bar_offset";
const MARGIN = 8;

function savedOffset() {
  try {
    const o = JSON.parse(localStorage.getItem(OFFSET_KEY) || "null");
    if (o && Number.isFinite(o.x) && Number.isFinite(o.y)) return { x: o.x, y: o.y };
  } catch {
    /* sem armazenamento: começa no canto */
  }
  return { x: 0, y: 0 };
}

/**
 * Arrasta o player segurando nas partes vazias (botões, barras e links continuam
 * funcionando normalmente). A posição fica salva neste navegador e nunca sai da tela.
 */
function useDraggable(
  topRef?: React.RefObject<HTMLElement>,
  bottomRef?: React.RefObject<HTMLElement>,
  /** Muda quando o elemento troca de tamanho (aberto/recolhido), para reencaixar. */
  layoutKey?: unknown
) {
  const ref = useRef<HTMLElement>(null);
  /** O último toque arrastou de verdade (e não foi só um clique)? */
  const movedRef = useRef(false);
  const [offset, setOffset] = useState(savedOffset);
  const [dragging, setDragging] = useState(false);
  const offsetRef = useRef(offset);
  offsetRef.current = offset;

  /** Mantém o card inteiro dentro da janela. */
  const clamp = useCallback((o: { x: number; y: number }) => {
    const el = ref.current;
    if (!el) return o;
    const r = el.getBoundingClientRect();
    // Posição do card sem o deslocamento atual (o canto padrão).
    const baseLeft = r.left - offsetRef.current.x;
    const baseTop = r.top - offsetRef.current.y;
    // clientWidth/Height descontam a barra de rolagem (innerWidth não).
    const view = document.documentElement;
    const top = Math.max(0, topRef?.current?.getBoundingClientRect().bottom ?? 0) + MARGIN;
    const navTop = bottomRef?.current?.getBoundingClientRect().top;
    const bottom = Math.min(view.clientHeight, navTop ?? Infinity) - MARGIN;
    const maxX = view.clientWidth - MARGIN - r.width - baseLeft;
    const maxY = bottom - r.height - baseTop;
    return {
      x: Math.round(Math.min(maxX, Math.max(MARGIN - baseLeft, o.x))),
      // Se não couber (tela muito baixa), prefere encostar no cabeçalho.
      y: Math.round(Math.max(top - baseTop, Math.min(maxY, o.y))),
    };
  }, [topRef, bottomRef]);

  // Ao abrir e ao redimensionar a janela, traz o card de volta se ele ficou fora.
  useLayoutEffect(() => {
    const fit = () => setOffset((o) => clamp(o));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [clamp, layoutKey]);

  /** Começa a arrastar de qualquer ponto do elemento. */
  const startDrag = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      const el = e.currentTarget;
      el.setPointerCapture(e.pointerId);
      setDragging(true);
      movedRef.current = false;
      e.preventDefault();

      const origin = { px: e.clientX, py: e.clientY, ox: offsetRef.current.x, oy: offsetRef.current.y };
      const handleMove = (ev: PointerEvent) => {
        if (!movedRef.current) {
          // Tremidinha do dedo não conta como arrastar.
          if (Math.abs(ev.clientX - origin.px) + Math.abs(ev.clientY - origin.py) <= 6) return;
          // Começa a contar daqui, para o elemento não dar um pulo ao "soltar" a folga.
          movedRef.current = true;
          origin.px = ev.clientX;
          origin.py = ev.clientY;
        }
        setOffset(clamp({ x: origin.ox + ev.clientX - origin.px, y: origin.oy + ev.clientY - origin.py }));
      };
      const handleUp = () => {
        setDragging(false);
        el.removeEventListener("pointermove", handleMove);
        el.removeEventListener("pointerup", handleUp);
        el.removeEventListener("pointercancel", handleUp);
        try {
          localStorage.setItem(OFFSET_KEY, JSON.stringify(offsetRef.current));
        } catch {
          /* posição vale só nesta visita */
        }
      };
      el.addEventListener("pointermove", handleMove);
      el.addEventListener("pointerup", handleUp);
      el.addEventListener("pointercancel", handleUp);
    },
    [clamp]
  );

  /** No player aberto só as partes vazias arrastam (botões, barras e links não). */
  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if ((e.target as HTMLElement).closest("button, input, a")) return;
      startDrag(e);
    },
    [startDrag]
  );

  const moved = useCallback(() => movedRef.current, []);

  return { ref, offset, dragging, onPointerDown, startDrag, moved };
}

/** Contorno que vai se preenchendo conforme a música avança. */
function TimeRing({ now }: { now: NowPlaying | null }) {
  const position = usePlaybackPosition(now, 1000);
  const fraction = now?.duration ? position / now.duration : 0;
  const r = 26;
  const length = 2 * Math.PI * r;
  return (
    <svg className={styles.ring} viewBox="0 0 56 56" aria-hidden="true">
      <circle cx="28" cy="28" r={r} className={styles.ringTrack} />
      {now && <circle cx="28" cy="28" r={r} className={styles.ringFill} strokeDasharray={length} strokeDashoffset={length * (1 - fraction)} />}
    </svg>
  );
}

function Progress({ now, onSeek }: { now: NowPlaying | null; onSeek(ms: number): void }) {
  /** Posição sob o dedo/mouse enquanto arrasta; só pula a música ao soltar. */
  const [drag, setDrag] = useState<number | null>(null);
  const elapsed = usePlaybackPosition(now);
  const duration = now?.duration || 0;
  const position = drag ?? elapsed;

  function commit() {
    if (drag === null) return;
    onSeek(drag);
    setDrag(null);
  }

  return (
    <div className={styles.progress}>
      <span>{formatTime(position)}</span>
      <Slider value={position} max={duration || 1} step={1000} label="Posição na música" text={`${formatTime(position)} de ${formatTime(duration)}`} disabled={!now} onChange={setDrag} onCommit={commit} />
      <span>{formatTime(duration)}</span>
    </div>
  );
}

function Slider({
  value,
  max,
  step,
  label,
  text,
  disabled,
  onChange,
  onCommit,
}: {
  value: number;
  max: number;
  step: number;
  label: string;
  text?: string;
  disabled?: boolean;
  onChange(v: number): void;
  onCommit?(): void;
}) {
  return (
    <input
      type="range"
      className={styles.slider}
      // A parte preenchida da trilha é desenhada no SCSS a partir desta variável.
      style={{ ["--fill" as string]: `${(value / max) * 100}%` }}
      min={0}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      aria-label={label}
      aria-valuetext={text}
      onChange={(e) => onChange(Number(e.target.value))}
      onPointerUp={onCommit}
      onPointerCancel={onCommit}
      onKeyUp={onCommit}
      onBlur={onCommit}
    />
  );
}

function formatTime(ms: number) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
