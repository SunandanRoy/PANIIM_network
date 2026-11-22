import { useMemo } from 'react';
import { controller } from '../controller';
import { store, useStore } from '../store';
import {
  Knob,
  Meter,
  ToggleButton,
  fmtDb,
  fmtTime,
  readDeckPeak,
  useGestureActive,
} from './controls';
import { CUE_COUNT, type DeckId } from '../../shared/protocol';
import { eqToDb, effectiveBpm, mapFilterKnob, tempoToRate } from '../../audio/mapping';

const MODE_LABEL: Record<string, string> = {
  none: 'No audio graph yet',
  inTab: 'In-tab audio',
  capture: 'Tab capture (processed in Mixer)',
  suspended: 'Audio paused by Chrome',
  failed: 'In-tab audio unavailable',
};

function filterText(v: number): string {
  const m = mapFilterKnob(v);
  if (m.bypass) return 'OFF';
  const f =
    m.frequency >= 1000 ? `${(m.frequency / 1000).toFixed(1)}k` : `${Math.round(m.frequency)}`;
  return `${m.type === 'lowpass' ? 'LP' : 'HP'} ${f}`;
}

export function DeckPanel({ id }: { id: DeckId }) {
  const d = useStore((s) => s.decks[id]);
  const focused = useStore((s) => s.focusedDeck === id);
  const handDecks = useStore((s) => s.settings.handDecks);
  const xfAssign = useStore((s) => s.settings.xfAssign[id]);
  const deckCount = useStore((s) => s.settings.deckCount);
  const readPeak = useMemo(() => readDeckPeak(id), [id]);
  const volActive = useGestureActive(id, 'volume');
  const tempoActive = useGestureActive(id, 'tempo');
  const st = d.state;
  const p = d.params;
  const empty = d.tabId === null;
  const bpm = d.tapBpm ?? (d.captureActive ? d.mixerBpm : (st?.bpm ?? null));
  const conf =
    d.tapBpm !== null ? 1 : d.captureActive ? d.mixerBpmConfidence : (st?.bpmConfidence ?? 0);
  const rate = st?.playbackRate ?? tempoToRate(p.tempo);
  const eff = effectiveBpm(bpm, rate);
  const needsCapture =
    !d.captureActive &&
    !!st &&
    (st.audioSilent ||
      st.audioMode === 'failed' ||
      st.audioMode === 'suspended' ||
      st.audioMode === 'capture');
  const hand = handDecks.left === id ? 'L' : handDecks.right === id ? 'R' : null;

  const setHand = (side: 'left' | 'right') =>
    void controller.updateSettings((s) => {
      const other = side === 'left' ? 'right' : 'left';
      const next = { ...s.handDecks, [side]: id };
      if (next[other] === id) next[other] = s.handDecks[side];
      return { ...s, handDecks: next };
    });

  return (
    <section
      className={`deck ${focused ? 'is-focused' : ''} ${empty ? 'is-empty' : ''}`}
      aria-label={`Deck ${id}`}
      onPointerDown={() => controller.focus(id)}
    >
      <header className="deck-head">
        <div className="deck-id" aria-hidden="true">
          {id}
        </div>
        <div className="deck-title">
          <div className="deck-track" title={st?.title}>
            {empty ? 'Empty deck' : st?.title || 'Connecting…'}
          </div>
          <div className="deck-sub">
            {empty
              ? 'Assign a track from the list'
              : st?.channel || (d.connected ? '' : 'Waiting for the tab…')}
          </div>
        </div>
        {st?.isAd && (
          <span
            className="badge badge-ad"
            title="An ad is playing: the deck is ducked to silence until it ends"
          >
            AD · muted
          </span>
        )}
        {hand && (
          <span
            className="badge badge-hand"
            title={`Controlled by your ${hand === 'L' ? 'left' : 'right'} hand`}
          >
            {hand === 'L' ? '✋ Left hand' : 'Right hand ✋'}
          </span>
        )}
        {!empty && (
          <button
            type="button"
            className="icon-btn"
            aria-label={`Eject deck ${id}`}
            title="Eject"
            onClick={() => void controller.assign(id, null)}
          >
            ⏏
          </button>
        )}
      </header>

      {!empty && (
        <>
          <div className="deck-status">
            <span className={`mode mode-${d.mode}`} title={`Audio mode: ${d.mode}`}>
              {MODE_LABEL[d.mode] ?? d.mode}
            </span>
            {!d.connected && <span className="warn">Disconnected (reconnecting)</span>}
            {d.tabId !== null && (
              <button
                type="button"
                className="link-btn"
                onClick={() => controller.focusTab(d.tabId as number)}
              >
                Go to tab
              </button>
            )}
          </div>

          {needsCapture && (
            <div className="callout" role="alert">
              <div>
                {st?.audioMode === 'suspended'
                  ? 'Chrome has not allowed audio processing in that tab yet.'
                  : st?.audioMode === 'failed'
                    ? 'This tab’s video is already wired to another audio graph (reload the YouTube tab after updating AirDeck).'
                    : st?.audioMode === 'capture'
                      ? 'This deck is set to tab-capture mode.'
                      : 'AirDeck hears silence from this tab while it plays.'}
              </div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void controller.enableCapture(id)}
              >
                Enable audio for this deck
              </button>
            </div>
          )}
          {d.captureHint && (
            <div className="callout" role="status">
              {d.captureHint}
            </div>
          )}
          {d.captureActive && (
            <div className="deck-status">
              <button
                type="button"
                className="link-btn"
                onClick={() => void controller.disableCapture(id)}
              >
                Switch back to in-tab audio
              </button>
            </div>
          )}

          <div className="deck-transport">
            <button
              type="button"
              className={`btn btn-play ${st?.paused === false ? 'is-playing' : ''}`}
              aria-label={st?.paused === false ? `Pause deck ${id}` : `Play deck ${id}`}
              onClick={() => controller.togglePlay(id)}
            >
              {st?.paused === false ? '❚❚ Pause' : '▶ Play'}
            </button>
            <div className="deck-time" aria-label="Position">
              <span className="big-num">{fmtTime(st?.currentTime ?? 0)}</span>
              <span className="muted"> / {fmtTime(st?.duration ?? 0)}</span>
              <span className="muted">
                {' '}
                · −{fmtTime((st?.duration ?? 0) - (st?.currentTime ?? 0))}
              </span>
            </div>
          </div>
          <input
            type="range"
            className="seek"
            min={0}
            max={Math.max(1, st?.duration ?? 1)}
            step={0.1}
            value={st?.currentTime ?? 0}
            aria-label={`Seek deck ${id}`}
            onChange={(e) => controller.seek(id, Number(e.target.value))}
          />

          <div className="cues" role="group" aria-label="Hot cues">
            {Array.from({ length: CUE_COUNT }, (_, i) => {
              const c = st?.cues[i];
              const set = typeof c === 'number';
              return (
                <button
                  type="button"
                  key={i}
                  className={`cue ${set ? 'is-set' : ''}`}
                  aria-label={set ? `Jump to cue ${i + 1} at ${fmtTime(c)}` : `Set cue ${i + 1}`}
                  title={
                    set
                      ? 'Click: jump · Shift+click: set here · Alt+click: delete'
                      : 'Click to set a cue here'
                  }
                  onClick={(e) => {
                    if (e.altKey) controller.deleteCue(id, i);
                    else if (e.shiftKey) controller.setCue(id, i);
                    else controller.hotCue(id, i);
                  }}
                >
                  <span className="cue-n">{i + 1}</span>
                  <span className="cue-t">{set ? fmtTime(c) : 'set'}</span>
                </button>
              );
            })}
            <ToggleButton
              on={!!st?.loop}
              onClick={() => controller.toggleLoop(id, 4)}
              label="Loop 4 beats (approximate)"
            >
              ⟳ 4
            </ToggleButton>
          </div>
          <div className="hint">Loops are seek-based and approximate.</div>

          <div className="deck-body">
            <div className="eq-col">
              {(
                [
                  ['eqHigh', 'killHigh', 'HIGH'],
                  ['eqMid', 'killMid', 'MID'],
                  ['eqLow', 'killLow', 'LOW'],
                ] as const
              ).map(([eq, kill, label]) => (
                <div className="eq-row" key={eq}>
                  <Knob
                    label={label}
                    deck={id}
                    control={eq}
                    value={p[eq]}
                    bipolar
                    onChange={(v) => controller.setParam(id, eq, v)}
                    format={(v) => fmtDb(eqToDb(v, p[kill] >= 0.5))}
                  />
                  <KillButton deck={id} kill={kill} on={p[kill] >= 0.5} label={label} />
                </div>
              ))}
            </div>
            <div className="fx-col">
              <Knob
                label="FILTER"
                deck={id}
                control="filter"
                value={p.filter}
                bipolar
                size={84}
                onChange={(v) => controller.setParam(id, 'filter', v)}
                format={filterText}
              />
              <Knob
                label="ECHO"
                deck={id}
                control="echo"
                value={p.echo}
                defaultValue={0}
                size={52}
                onChange={(v) => controller.setParam(id, 'echo', v)}
              />
              <Knob
                label="REVERB"
                deck={id}
                control="reverb"
                value={p.reverb}
                defaultValue={0}
                size={52}
                onChange={(v) => controller.setParam(id, 'reverb', v)}
              />
            </div>
            <div className={`vol-col ${volActive ? 'is-active' : ''}`}>
              <input
                type="range"
                className="fader"
                min={0}
                max={1}
                step={0.005}
                value={p.volume}
                aria-label={`Volume deck ${id}`}
                onChange={(e) => controller.setParam(id, 'volume', Number(e.target.value))}
                onKeyDown={(e) => e.stopPropagation()}
              />
              <Meter read={readPeak} label={`Level deck ${id}`} />
              <div className="knob-label">VOL {Math.round(p.volume * 100)}</div>
            </div>
          </div>

          <div className={`tempo-row ${tempoActive ? 'is-active' : ''}`}>
            <label className="tempo-label" htmlFor={`tempo-${id}`}>
              TEMPO {((rate - 1) * 100).toFixed(1)}%
            </label>
            <input
              id={`tempo-${id}`}
              type="range"
              className="tempo"
              min={0}
              max={1}
              step={1 / 320}
              value={p.tempo}
              onChange={(e) => controller.setParam(id, 'tempo', Number(e.target.value))}
              onDoubleClick={() => controller.resetParam(id, 'tempo')}
              onKeyDown={(e) => e.stopPropagation()}
            />
            <button
              type="button"
              className="btn btn-small"
              onClick={() => controller.nudge(id, -1)}
              aria-label="Nudge slower"
            >
              −
            </button>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => controller.nudge(id, 1)}
              aria-label="Nudge faster"
            >
              +
            </button>
            <ToggleButton
              on={p.keyLock >= 0.5}
              onClick={() => controller.toggle(id, 'keyLock')}
              label="Key lock (preserve pitch)"
            >
              🔒 KEY
            </ToggleButton>
          </div>

          <div className="bpm-row">
            <div className="bpm" title="Estimated from the audio; approximate. Tap to override.">
              <span className="big-num">{eff ? eff.toFixed(1) : '—'}</span>
              <span className="muted"> BPM{d.tapBpm !== null ? ' (tapped)' : ' ≈'}</span>
              <ConfidenceDots value={conf} />
            </div>
            <button type="button" className="btn" onClick={() => controller.tapTempo(id)}>
              TAP
            </button>
            {(d.tapBpm !== null || bpm !== null) && (
              <button type="button" className="link-btn" onClick={() => controller.clearTap(id)}>
                re-detect
              </button>
            )}
          </div>

          <div className="deck-foot">
            <span className="muted">Crossfader side:</span>
            {(['A', 'thru', 'B'] as const).map((side) => (
              <ToggleButton
                key={side}
                on={xfAssign === side}
                className="btn-small"
                label={`Crossfader assign ${side}`}
                onClick={() =>
                  void controller.updateSettings((s) => ({
                    ...s,
                    xfAssign: { ...s.xfAssign, [id]: side },
                  }))
                }
              >
                {side === 'thru' ? 'THRU' : side}
              </ToggleButton>
            ))}
            {deckCount > 2 && (
              <>
                <span className="muted">Hand:</span>
                <ToggleButton
                  on={handDecks.left === id}
                  className="btn-small"
                  label={`Left hand controls deck ${id}`}
                  onClick={() => setHand('left')}
                >
                  L
                </ToggleButton>
                <ToggleButton
                  on={handDecks.right === id}
                  className="btn-small"
                  label={`Right hand controls deck ${id}`}
                  onClick={() => setHand('right')}
                >
                  R
                </ToggleButton>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function KillButton({
  deck,
  kill,
  on,
  label,
}: {
  deck: DeckId;
  kill: 'killLow' | 'killMid' | 'killHigh';
  on: boolean;
  label: string;
}) {
  const active = useGestureActive(deck, kill);
  return (
    <ToggleButton
      on={on}
      active={active}
      className="kill"
      label={`${label} kill deck ${deck}`}
      onClick={() => controller.toggle(deck, kill)}
    >
      {on ? 'KILLED' : 'KILL'}
    </ToggleButton>
  );
}

function ConfidenceDots({ value }: { value: number }) {
  const n = Math.round(value * 4);
  return (
    <span
      className="conf"
      role="img"
      aria-label={`Confidence ${Math.round(value * 100)}%`}
      title={`Confidence ${Math.round(value * 100)}%`}
    >
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className={i < n ? 'on' : ''} />
      ))}
    </span>
  );
}

export function focusDeck(id: DeckId) {
  store.set({ focusedDeck: id });
}
