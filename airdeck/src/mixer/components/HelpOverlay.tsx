import { store } from '../store';
import { SHORTCUTS } from '../keyboard';
import { CheatSheet } from './CheatSheet';
import { Modal } from './Modal';

export function HelpOverlay() {
  return (
    <Modal
      title="Gestures and keyboard shortcuts"
      onClose={() => store.set({ overlay: 'none' })}
      wide
    >
      <div className="help-grid">
        <div>
          <h3>Gestures</h3>
          <p className="muted">
            Left hand drives the left deck (A), right hand the right deck (B). Nothing changes
            unless you pinch.
          </p>
          <CheatSheet />
        </div>
        <div>
          <h3>Keyboard</h3>
          <table className="sheet">
            <tbody>
              {SHORTCUTS.map((s) => (
                <tr key={s.keys}>
                  <td>
                    <kbd>{s.keys}</kbd>
                  </td>
                  <td>{s.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3>Mouse</h3>
          <p className="muted">
            Knobs: drag up/down, scroll, or arrow keys; double-click resets. Cue pads: click to jump
            (or set), Shift+click to set, Alt+click to delete.
          </p>
        </div>
      </div>
    </Modal>
  );
}
