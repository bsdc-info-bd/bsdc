import { useCallback, useRef, useState, type DragEvent, type ReactElement } from 'react';
import { Banner, Button, Field, useCorporateEnv } from '@kit';
import { EDITABLE_AD_IMAGE_TYPES, uploadAdCreativeImage } from './ad-media';
import { AdImageEditorModal } from './AdImageField';
import { BILLBOARD_ASPECT_PRESETS, BILLBOARD_IMAGE_LIMITS } from './billboards';

export interface BillboardImageFieldProps {
  imageUrl: string;
  imageAlt: string;
  error?: string | undefined;
  onChange: (next: { imageUrl: string; imageAlt: string }) => void;
}

const MAX_BILLBOARD_IMAGE_BYTES = BILLBOARD_IMAGE_LIMITS.maxBytes;
const ALLOWED_BILLBOARD_IMAGE_TYPES: readonly string[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
];

function humanBytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/**
 * Complete billboard image system: HTTPS URL, drag-and-drop, clipboard paste,
 * and a crop/filter upload pipeline that reuses the audited ad-creative
 * transport (staff identity, ImgBB proxy, MIME normalisation, retry, timeout).
 *
 * Every path — typed URL, dropped file, pasted image, picked file — lands in
 * the same validated HTTPS URL field, so the sanitizer's rules are the only
 * rules an image can arrive through.
 */
export function BillboardImageField({
  imageUrl,
  imageAlt,
  error,
  onChange,
}: BillboardImageFieldProps): ReactElement {
  const env = useCorporateEnv();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [pendingFile, setPendingFile] = useState<File | null>(null);

  const setUrl = useCallback(
    (url: string, alt = imageAlt): void => {
      onChange({ imageUrl: url, imageAlt: alt });
    },
    [imageAlt, onChange],
  );

  const uploadDirect = useCallback(
    async (file: File): Promise<void> => {
      setUploading(true);
      setUploadError(null);
      try {
        const uploaded = await uploadAdCreativeImage(env, file);
        setUrl(uploaded.url, imageAlt.trim() || file.name.replace(/\.[^.]+$/, ''));
        setPendingFile(null);
      } catch (failure) {
        setUploadError(failure instanceof Error ? failure.message : 'Image upload failed.');
      } finally {
        setUploading(false);
      }
    },
    [env, imageAlt, setUrl],
  );

  const acceptFile = useCallback(
    (file: File | null | undefined): void => {
      if (!file) return;
      setUploadError(null);
      const type = file.type.split(';')[0]?.trim().toLowerCase() ?? '';
      if (!ALLOWED_BILLBOARD_IMAGE_TYPES.includes(type)) {
        setUploadError('Choose a JPG, PNG, WebP, GIF, or AVIF image file.');
        return;
      }
      if (file.size <= 0) {
        setUploadError('The selected image file is empty.');
        return;
      }
      if (file.size > MAX_BILLBOARD_IMAGE_BYTES) {
        setUploadError(`Image must be ${humanBytes(MAX_BILLBOARD_IMAGE_BYTES)} or smaller.`);
        return;
      }
      if (EDITABLE_AD_IMAGE_TYPES.includes(type)) {
        setPendingFile(file);
        return;
      }
      void uploadDirect(file);
    },
    [uploadDirect],
  );

  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDragging(false);
    acceptFile(event.dataTransfer.files?.[0]);
  };

  return (
    <div className="kit-stack" style={{ gap: 'var(--sp-2)' }}>
      <div className="kit-grid kit-grid--2">
        <Field
          label="Image URL (HTTPS)"
          value={imageUrl}
          hint="Upload or drop an image below, or paste a direct https:// image URL."
          error={error}
          onChange={(event) => setUrl(event.target.value)}
        />
        <Field
          label="Image alt text"
          value={imageAlt}
          maxLength={200}
          hint="Describes the image for screen readers; filled from the file name when empty."
          onChange={(event) => setUrl(imageUrl, event.target.value)}
        />
      </div>

      <div
        role="region"
        aria-label="Billboard image upload"
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onPaste={(event) => {
          const file = [...event.clipboardData.items]
            .find((item) => item.kind === 'file')
            ?.getAsFile();
          if (file) {
            event.preventDefault();
            acceptFile(file);
          }
        }}
        style={{
          border: `1px dashed ${dragging ? '#15803d' : '#D1D5DB'}`,
          borderRadius: 8,
          padding: 16,
          textAlign: 'center',
          background: dragging ? '#F0FDF4' : '#F9FAFB',
          transition: 'background 150ms ease, border-color 150ms ease',
        }}
      >
        <p className="kit-small" style={{ marginTop: 0 }}>
          {dragging
            ? 'Drop the image to attach it.'
            : `Drag an image here, paste from the clipboard, or pick a file — JPG, PNG, WebP, GIF or AVIF up to ${humanBytes(MAX_BILLBOARD_IMAGE_BYTES)}.`}
        </p>
        <input
          ref={inputRef}
          type="file"
          accept={ALLOWED_BILLBOARD_IMAGE_TYPES.join(',')}
          style={{ display: 'none' }}
          onChange={(event) => {
            const file = event.target.files?.[0] ?? null;
            event.target.value = '';
            acceptFile(file);
          }}
        />
        <div className="kit-row" style={{ justifyContent: 'center' }}>
          <Button
            type="button"
            size="small"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
          >
            {uploading ? 'Uploading…' : 'Upload image'}
          </Button>
          {imageUrl.trim() !== '' ? (
            <Button
              type="button"
              size="small"
              variant="quiet"
              disabled={uploading}
              onClick={() => setUrl('')}
            >
              Remove image
            </Button>
          ) : null}
        </div>
        {imageUrl.trim() !== '' ? (
          <img
            src={imageUrl}
            alt={imageAlt || 'Billboard image preview'}
            style={{
              display: 'block',
              maxWidth: 280,
              maxHeight: 140,
              margin: '12px auto 0',
              borderRadius: 8,
              border: '1px solid #E5E5E5',
              objectFit: 'cover',
            }}
          />
        ) : null}
      </div>

      {uploadError !== null ? (
        <Banner tone="bad" title="Image upload failed">
          <p className="kit-small">{uploadError}</p>
        </Banner>
      ) : null}

      {pendingFile !== null ? (
        <AdImageEditorModal
          file={pendingFile}
          busy={uploading}
          error={uploadError}
          title="Crop and prepare billboard image"
          presets={BILLBOARD_ASPECT_PRESETS}
          onClose={() => {
            if (!uploading) setPendingFile(null);
          }}
          onUpload={(fileToSend) => void uploadDirect(fileToSend)}
        />
      ) : null}
    </div>
  );
}
