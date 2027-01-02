import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../lib/i18n';

/** One dialog, mounted only while a figure is open. Keep it outside the
 * horizontally scrolling table, where a cell inherits nowrap and end alignment. */
export function AttendanceButton({
  label,
  summary,
  warning,
  onDetail,
  children,
}: {
  label: string;
  summary: string;
  warning?: string;
  onDetail: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const node = dialog.current;
    if (!open || !node || node.open) return;
    if (typeof node.showModal === 'function') node.showModal();
    else node.setAttribute('open', '');
  }, [open]);
  const close = () => {
    dialog.current?.close?.();
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        className="link-button attendance-figure"
        aria-label={[label, summary, warning].filter(Boolean).join(' · ')}
        onClick={() => setOpen(true)}
      >
        {children}
      </button>
      {open &&
        createPortal(
          <dialog
            ref={dialog}
            aria-label={label}
            className="notice-dialog"
            onClose={() => setOpen(false)}
          >
            <h3>{label}</h3>
            <p>{summary}</p>
            {warning && <p className="growth-down">● {warning}</p>}
            <div className="row">
              <button
                type="button"
                onClick={() => {
                  close();
                  onDetail();
                }}
              >
                {t('Event detail')}
              </button>
              <button type="button" onClick={close}>
                {t('Close')}
              </button>
            </div>
          </dialog>,
          document.body,
        )}
    </>
  );
}
