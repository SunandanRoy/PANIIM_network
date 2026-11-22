import { controller } from '../controller';
import { useStore } from '../store';
import { DECK_IDS } from '../../shared/protocol';
import { fmtTime } from './controls';

export function TrackList() {
  const tracks = useStore((s) => s.tracks);
  const decks = useStore((s) => s.decks);
  const deckCount = useStore((s) => s.settings.deckCount);
  const visible = DECK_IDS.slice(0, deckCount);
  return (
    <aside className="tracks" aria-label="YouTube tabs in this window">
      <div className="panel-head">
        <h2>Tracks</h2>
        <button
          type="button"
          className="icon-btn"
          aria-label="Refresh track list"
          title="Refresh"
          onClick={() => void controller.refreshTracks()}
        >
          ↻
        </button>
      </div>
      {tracks.length === 0 && (
        <p className="empty-note">
          No YouTube videos open in this window. Open a few youtube.com/watch tabs; they appear here
          automatically.
        </p>
      )}
      <ul className="track-list">
        {tracks.map((t) => {
          const onDeck = DECK_IDS.find((d) => decks[d].tabId === t.tabId) ?? null;
          return (
            <li key={t.tabId} className={`track ${onDeck ? 'is-assigned' : ''}`}>
              <div className="thumb" aria-hidden="true">
                {t.thumbnail ? (
                  <img src={t.thumbnail} alt="" />
                ) : (
                  <span>{(t.title || '?').slice(0, 1)}</span>
                )}
                {onDeck && <span className="thumb-deck">{onDeck}</span>}
              </div>
              <div className="track-info">
                <div className="track-title" title={t.title}>
                  {t.title}
                </div>
                <div className="track-meta">
                  {t.channel && <span>{t.channel}</span>}
                  {t.duration > 0 && <span>{fmtTime(t.duration)}</span>}
                  <span className={t.paused ? 'muted' : 'playing'}>
                    {t.paused ? '❚❚ paused' : '▶ playing'}
                  </span>
                </div>
                <div className="assign" role="group" aria-label={`Assign ${t.title} to a deck`}>
                  {visible.map((d) => (
                    <button
                      type="button"
                      key={d}
                      className={`btn btn-small ${onDeck === d ? 'is-on' : ''}`}
                      aria-pressed={onDeck === d}
                      aria-label={`Load on deck ${d}`}
                      onClick={() => void controller.assign(d, onDeck === d ? null : t.tabId)}
                    >
                      {onDeck === d ? `On ${d}` : `→ ${d}`}
                    </button>
                  ))}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
