import { Trash2, Upload } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ProgressBar } from '@/design-system';
import { isConfigured } from '@/lib/env';
import { DataError } from '@/lib/supabase/errors';

export interface NidUploadFieldProps {
  label: string;
  /** The uploaded URL, or `''` when nothing has been chosen. */
  value: string;
  onUploaded: (url: string) => void;
  disabled?: boolean;
  className?: string;
}

/**
 * One optional NID photograph on the badge application.
 *
 * This follows `AvatarUploader` for the mechanics — a visually hidden file input
 * behind a real button, progress from the uploader, and the same error-key
 * resolution — but it deliberately does *not* call `recordMediaAsset`.
 *
 * That omission is the point. Filing an upload in the member's media library is
 * what makes the gallery picker offer it again later, which is exactly right for
 * a face and exactly wrong for an identity document: nobody composing a post
 * should be one tap away from putting their NID in front of the whole platform.
 * The URL is stored on the application row instead, and migration 0208 closes
 * that table to every direct read, so the only code that can reach it is the
 * review function, for staff holding the badge review permission.
 *
 * The upload itself still goes to ImgBB, like every other picture on BSDC. That
 * is a real limitation and the copy on the apply page says so rather than
 * implying these files are private storage: a URL that reaches somebody can be
 * opened by them.
 *
 * There is also deliberately no "open the picture" link once it is uploaded.
 * Staff see it on the review page, where the access is audited; a member
 * re-opening their own NID in a new tab on a shared machine would leave it in
 * that browser's history for no benefit they asked for.
 */
export function NidUploadField({
  label,
  value,
  onUploaded,
  disabled = false,
  className,
}: NidUploadFieldProps) {
  const { t } = useTranslation();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const busy = progress !== null;

  async function onFile(file: File) {
    setErrorKey(null);
    setProgress(0);
    try {
      const { uploadMedia, MediaError } = await import('@/lib/storage/upload');
      const result = await uploadMedia(file, {
        // 'other' is the honest purpose: the media contract has no
        // identity-document purpose, and inventing one would need a migration to
        // widen `media_assets_purpose_check` for a table this never writes to.
        purpose: 'other',
        onProgress: setProgress,
      }).catch((error: unknown) => {
        throw error instanceof MediaError ? error : new Error('media.errors.failed');
      });

      onUploaded(result.url);
    } catch (error) {
      let key = 'media.errors.failed';
      if (error instanceof DataError) {
        key =
          error.messageKey === 'data.errors.signInRequired'
            ? 'media.errors.signInRequired'
            : 'media.errors.failed';
      } else if (error instanceof Error && error.message.startsWith('media.')) {
        key = error.message;
      }
      setErrorKey(key);
    } finally {
      setProgress(null);
    }
  }

  return (
    <div className={className}>
      <span id={`${inputId}-label`} className="block text-sm font-medium text-text">
        {label}
      </span>

      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
        className="sr-only"
        disabled={disabled || busy}
        aria-labelledby={`${inputId}-label`}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void onFile(file);
          // Cleared so choosing the same picture again still fires onChange.
          event.target.value = '';
        }}
      />

      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          iconStart={busy ? undefined : <Upload size={15} aria-hidden="true" />}
          disabled={disabled || busy}
          onClick={() => inputRef.current?.click()}
        >
          {busy ? t('media.uploading') : t('badge.apply.chooseFile')}
        </Button>

        {value !== '' && !busy && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            iconStart={<Trash2 size={14} aria-hidden="true" />}
            onClick={() => {
              setErrorKey(null);
              onUploaded('');
            }}
          >
            {t('media.remove')}
          </Button>
        )}
      </div>

      {busy && (
        <ProgressBar value={progress ?? 0} label={t('media.uploading')} className="mt-2 max-w-xs" />
      )}

      {value !== '' && !busy && (
        <p className="mt-1.5 text-sm text-green-700">{t('media.uploaded')}</p>
      )}

      {errorKey !== null && (
        <p role="alert" className="mt-1.5 text-sm text-danger">
          {t(errorKey)}
        </p>
      )}

      {/* The upload needs Supabase configured only to record an asset, which this
          component never does, but the uploader itself refuses without storage
          credentials — so say why the button is dead instead of leaving it inert. */}
      {!isConfigured.supabase && !busy && errorKey === null && (
        <p className="mt-1.5 text-sm text-muted">{t('media.errors.notConfigured')}</p>
      )}
    </div>
  );
}
