"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

/** Native modal behavior keeps focus inside the form and restores its trigger. */
export function WorkspaceDialog({
  labelledBy,
  onDismiss,
  children,
  wide = false,
}: {
  labelledBy: string;
  onDismiss: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const firstField = dialog.querySelector<HTMLInputElement>("input:not(:disabled)");
    if (firstField) firstField.autofocus = true;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      aria-modal="true"
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onDismiss();
      }}
      className={`fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] overflow-y-auto overscroll-contain rounded-lg border border-[var(--ib-border-control)] bg-[var(--ib-surface-1)] p-0 text-[var(--ib-text-primary)] shadow-[var(--shadow-float)] backdrop:bg-black/65 ${wide ? "max-w-xl" : "max-w-lg"}`}
    >
      <div>{children}</div>
    </dialog>
  );
}
