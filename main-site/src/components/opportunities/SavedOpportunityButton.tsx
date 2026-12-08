import { Bookmark, BookmarkCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/design-system';
import {
  toggleSavedOpportunity,
  type SavedOpportunityKind,
} from '@/lib/opportunities/saved-repository';
import { dataErrorKey } from '@/lib/supabase/errors';

export interface SavedOpportunityButtonProps {
  kind: SavedOpportunityKind;
  targetId: string;
  initialSaved?: boolean;
  onChange?: (saved: boolean) => void;
  className?: string;
}

/**
 * Synced Web <-> Android save/bookmark toggle button backed by `toggle_saved_opportunity` (0206).
 */
export function SavedOpportunityButton({
  kind,
  targetId,
  initialSaved = false,
  onChange,
  className,
}: SavedOpportunityButtonProps) {
  const { t, i18n } = useTranslation();
  const isBn = i18n.language === 'bn';
  const [saved, setSaved] = useState(initialSaved);
  const [busy, setBusy] = useState(false);

  async function handleToggle() {
    if (busy) return;
    setBusy(true);
    try {
      const next = await toggleSavedOpportunity(kind, targetId);
      setSaved(next);
      onChange?.(next);
      toast.success(
        next
          ? isBn
            ? 'সংরক্ষিত তালিকায় যুক্ত হয়েছে'
            : 'Saved across your devices'
          : isBn
            ? 'সংরক্ষিত তালিকা থেকে সরানো হয়েছে'
            : 'Removed from saved items',
      );
    } catch (error) {
      toast.error(t(dataErrorKey(error)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      type="button"
      variant={saved ? 'secondary' : 'outline'}
      size="sm"
      disabled={busy}
      className={className}
      aria-pressed={saved}
      onClick={() => {
        void handleToggle();
      }}
    >
      {saved ? (
        <BookmarkCheck size={15} aria-hidden="true" />
      ) : (
        <Bookmark size={15} aria-hidden="true" />
      )}
      {saved ? (isBn ? 'সংরক্ষিত' : 'Saved') : isBn ? 'সংরক্ষণ' : 'Save'}
    </Button>
  );
}
