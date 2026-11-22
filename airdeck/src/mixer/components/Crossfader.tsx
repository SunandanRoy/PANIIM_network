import { controller } from '../controller';
import { useStore } from '../store';
import { useGestureActive } from './controls';
import { equalPower } from '../../audio/mapping';

export function Crossfader() {
  const x = useStore((s) => s.crossfader);
  const active = useGestureActive(null, 'crossfader');
  const { a, b } = equalPower(x);
  return (
    <div className={`xfader ${active ? 'is-active' : ''}`}>
      <span className="xf-side" aria-hidden="true">
        A <small>{Math.round(a * 100)}%</small>
      </span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.005}
        value={x}
        aria-label="Crossfader"
        aria-valuetext={`A ${Math.round(a * 100)} percent, B ${Math.round(b * 100)} percent`}
        onChange={(e) => controller.setCrossfader(Number(e.target.value))}
        onDoubleClick={() => controller.setCrossfader(0.5)}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <span className="xf-side" aria-hidden="true">
        <small>{Math.round(b * 100)}%</small> B
      </span>
    </div>
  );
}
