import { useEffect, useRef } from 'react';

export function Dialog({ title, onClose, locked = false, children, className = '' }) {
  const dialog = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog ref={dialog} className={className} aria-labelledby="dialog-title" onCancel={(event) => {
      event.preventDefault();
      if (!locked) onClose();
    }}>
      <div className="dialog-heading">
        <h2 id="dialog-title">{title}</h2>
        <button className="icon-button" type="button" onClick={onClose} disabled={locked} aria-label="Close dialog">×</button>
      </div>
      {children}
    </dialog>
  );
}
