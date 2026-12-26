/** The note at the start of a chat. Opens the encryption details. */
export function EncryptionNotice({ peerName, onOpen }: { peerName: string; onOpen: () => void }) {
  return (
    <button type="button" className="e2e-notice" onClick={onOpen}>
      <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
        <rect x="3" y="7" width="10" height="7" rx="1.5" fill="currentColor" />
        <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </svg>{" "}
      Messages are end-to-end encrypted. Only you and {peerName} can read them, not Holoraa. Tap to learn more.
    </button>
  );
}
