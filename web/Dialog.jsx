import { useEffect, useRef } from 'react';

export default function Dialog({ title, onClose, className, children }) {
  const ref = useRef(null);
  useEffect(() => { ref.current.showModal(); }, []);
  return (
    <dialog ref={ref} className={className} aria-labelledby="dialog-title" onClose={onClose}>
      <div className="dialog-head">
        <h2 id="dialog-title">{title}</h2>
        <button type="button" onClick={() => ref.current.close()}>Close</button>
      </div>
      {children}
    </dialog>
  );
}
