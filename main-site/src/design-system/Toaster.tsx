import { Toaster as SonnerToaster } from 'sonner';

/** App-wide toast surface uses the fixed light white + emerald theme. */
export function Toaster() {
  return (
    <SonnerToaster
      theme="light"
      position="bottom-center"
      richColors={false}
      closeButton
      toastOptions={{
        classNames: {
          toast: 'rounded-card border border-border bg-surface text-text shadow-raised',
          description: 'text-muted',
        },
      }}
    />
  );
}
