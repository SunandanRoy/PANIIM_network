export const GESTURE_SHEET: { gesture: string; does: string; tip: string }[] = [
  {
    gesture: '🤏 Pinch + move up/down',
    does: 'Deck volume',
    tip: 'Relative to where you pinched. Release to keep the value.',
  },
  {
    gesture: '🤏 Pinch + rotate wrist',
    does: 'Filter knob',
    tip: 'Turn one way for lowpass, the other for highpass. Centre is off.',
  },
  {
    gesture: '🤏🤏 Both hands pinch + move left/right',
    does: 'Crossfader',
    tip: 'Hold both pinches briefly, then move together.',
  },
  {
    gesture: '✊ Fist held ~0.4 s',
    does: 'Play / pause that deck',
    tip: 'Quick fists are ignored.',
  },
  {
    gesture: '🤟 Three fingers up + move down / up',
    does: 'Low kill / restore',
    tip: 'Snaps to killed or full.',
  },
  {
    gesture: '🤏 Pinch + fast flick left/right',
    does: 'Tempo nudge ±4%',
    tip: 'Speed matters, not distance.',
  },
  { gesture: '🤏🤏 Two quick pinches', does: 'Hot cue 1', tip: 'Sets cue 1 if it is empty.' },
  {
    gesture: '☝️ Point + hold still 0.6 s',
    does: 'Click',
    tip: 'Your index finger is a cursor; a ring fills, then it clicks.',
  },
  {
    gesture: '✋ Open palm to camera, 1 s',
    does: 'Freeze / unfreeze everything',
    tip: 'A lock icon shows while frozen.',
  },
];

export function CheatSheet() {
  return (
    <table className="sheet">
      <thead>
        <tr>
          <th>Gesture</th>
          <th>Does</th>
          <th>Tip</th>
        </tr>
      </thead>
      <tbody>
        {GESTURE_SHEET.map((g) => (
          <tr key={g.gesture}>
            <td>{g.gesture}</td>
            <td>
              <strong>{g.does}</strong>
            </td>
            <td className="muted">{g.tip}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
