import {useEffect, useRef, type ReactNode} from 'react';

/** Native modal dialog: focus trap, Esc to cancel and an inert page behind it. */
export function Dialog({label, role = 'dialog', onCancel, children, className = ''}: {
  label: string; role?: 'dialog' | 'alertdialog'; onCancel(): void; children: ReactNode; className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    const cancel = (event: Event) => { event.preventDefault(); onCancel(); };
    dialog.addEventListener('cancel', cancel);
    return () => { dialog.removeEventListener('cancel', cancel); if (dialog.open) dialog.close(); };
  }, [onCancel]);
  return <dialog ref={ref} className={`sheet ${className}`} role={role} aria-label={label}>{children}</dialog>;
}
