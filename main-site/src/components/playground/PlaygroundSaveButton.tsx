import { Save } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/design-system';
import { usePlayground } from '@/hooks/use-opportunities';
import type { SketchLanguage } from '@/lib/opportunities/opportunity-types';
import { dataErrorKey } from '@/lib/supabase/errors';

interface PlaygroundSaveButtonProps {
  id?: string | undefined;
  title: string;
  language: SketchLanguage;
  code: string;
  onSaved: (id: string) => void;
}

/** Account-only persistence; guests never load the sketch repository or date-fns. */
export default function PlaygroundSaveButton({
  id,
  title,
  language,
  code,
  onSaved,
}: PlaygroundSaveButtonProps) {
  const { t } = useTranslation();
  const playground = usePlayground();

  async function save() {
    try {
      const saved = await playground.save({
        ...(id === undefined ? {} : { id }),
        title: title.trim().length > 0 ? title.trim() : t('playground.untitled'),
        language,
        code,
      });
      onSaved(saved.id);
      toast.success(t('playground.saved'));
    } catch (error) {
      toast.error(t(dataErrorKey(error)));
    }
  }

  return (
    <Button
      variant="secondary"
      disabled={playground.isSaving}
      onClick={() => {
        void save();
      }}
    >
      <Save size={16} />
      {t('playground.save')}
    </Button>
  );
}
