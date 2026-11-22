import { controller } from '../controller';
import { store } from '../store';
import { Modal } from './Modal';

export function RecordNotice() {
  return (
    <Modal title="Record the master mix" onClose={() => store.set({ overlay: 'none' })}>
      <p>
        <strong>Recordings are for personal use only.</strong> The music on YouTube belongs to its
        creators; do not publish or share recordings you do not have the rights to.
      </p>
      <p className="muted">
        AirDeck records the master output locally to a .webm file (Opus). Nothing is uploaded. While
        recording, each deck tab is captured and played back through the Mixer, so you keep hearing
        everything.
      </p>
      <p className="muted">
        If Chrome refuses to capture a tab directly, switch to that tab and click the AirDeck
        toolbar button once; it is then added to the recording.
      </p>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={() => store.set({ overlay: 'none' })}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-danger"
          onClick={() => void controller.startRecording()}
        >
          ● Start recording
        </button>
      </div>
    </Modal>
  );
}
