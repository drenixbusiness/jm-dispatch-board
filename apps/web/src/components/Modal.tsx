import * as Dialog from '@radix-ui/react-dialog';
import { Copy } from 'lucide-react';
import type { ReactNode } from 'react';
import { useToast } from '../lib/toast';

export function Modal({
  open,
  onOpenChange,
  title,
  children,
  wide,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content
          className="dialog-content glass-float max-h-[90dvh] overflow-auto"
          style={wide ? { width: 'min(620px, calc(100vw - 32px))' } : undefined}
          // A Glass dropdown or calendar opened from the form lives outside the dialog element:
          // clicks in it are not "outside", and Esc closes only the dropdown.
          onPointerDownOutside={(e) => {
            if ((e.target as HTMLElement | null)?.closest?.('[data-floating]')) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if ((e.target as HTMLElement | null)?.closest?.('[data-floating]')) e.preventDefault();
          }}
          onEscapeKeyDown={(e) => {
            if (document.querySelector('[data-floating]')) e.preventDefault();
          }}
        >
          <Dialog.Title className="mb-3 font-serif text-[18px]">{title}</Dialog.Title>
          <Dialog.Description className="sr-only">{title}</Dialog.Description>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function OneTimePassword({ pw, onDone }: { pw: string; onDone: () => void }) {
  const toast = useToast();
  return (
    <div>
      <p className="mb-2 text-text-2">
        Give this temporary password to the user. It is shown only once; they must change it at
        first sign-in.
      </p>
      <div
        className="mono mb-4 flex items-center justify-between rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-[15px] select-all"
        data-testid="temp-password"
      >
        {pw}
        <button
          className="btn btn-sm"
          onClick={() => {
            void navigator.clipboard?.writeText(pw);
            toast({ title: 'Copied', tone: 'ok' });
          }}
        >
          <Copy size={13} /> Copy
        </button>
      </div>
      <button className="btn btn-primary w-full justify-center" onClick={onDone}>
        Done
      </button>
    </div>
  );
}

/** Confirm dialog for destructive actions. */
export function Confirm({
  open,
  title,
  children,
  action,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  action: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal open={open} onOpenChange={(o) => !o && onCancel()} title={title}>
      <div className="mb-4 text-text-2">{children}</div>
      <div className="flex justify-end gap-2">
        <button className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn btn-danger" onClick={onConfirm}>
          {action}
        </button>
      </div>
    </Modal>
  );
}
