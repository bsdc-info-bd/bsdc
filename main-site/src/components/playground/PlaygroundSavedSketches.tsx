import { Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '@/design-system';
import { usePlayground } from '@/hooks/use-opportunities';
import { formatRelativeTime } from '@/lib/format';
import type { Sketch } from '@/lib/opportunities/opportunity-types';

interface PlaygroundSavedSketchesProps {
  onSelect: (sketch: Sketch) => void;
}

/** Loaded only for signed-in members, who can actually see saved sketches. */
export default function PlaygroundSavedSketches({ onSelect }: PlaygroundSavedSketchesProps) {
  const { t, i18n } = useTranslation();
  const playground = usePlayground();
  const language = i18n.language === 'en' ? 'en' : 'bn';

  if (playground.sketches.length === 0) return null;

  return (
    <section className="mt-6" aria-labelledby="my-sketches">
      <h2 id="my-sketches" className="text-lg font-semibold">
        {t('playground.mySketches')}
      </h2>
      <ul className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {playground.sketches.map((sketch) => (
          <Card as="li" key={sketch.id} padded={false} className="flex items-center gap-2 p-3">
            <button
              type="button"
              className="min-w-0 flex-1 text-start"
              onClick={() => onSelect(sketch)}
            >
              <span className="fab-truncate block text-sm font-semibold">{sketch.title}</span>
              <span className="block text-2xs text-muted">
                {t(`playground.languages.${sketch.language}`)} ·{' '}
                {formatRelativeTime(new Date(sketch.updatedAt), language)}
              </span>
            </button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void playground.remove(sketch.id);
              }}
            >
              <Trash2 size={14} />
              <span className="fab-sr-only">{t('common.delete')}</span>
            </Button>
          </Card>
        ))}
      </ul>
    </section>
  );
}
