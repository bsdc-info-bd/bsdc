import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Banner, Button, Card, Field, Loading, parseDocCode } from '@kit';

type BarcodeResult = { readonly rawValue?: string };
type BarcodeDetectorLike = {
  detect: (source: ImageBitmapSource) => Promise<readonly BarcodeResult[]>;
};
type BarcodeDetectorCtor = new (opts: { formats: readonly string[] }) => BarcodeDetectorLike;

function getBarcodeDetector(): BarcodeDetectorCtor | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
  return typeof candidate === 'function' ? (candidate as BarcodeDetectorCtor) : null;
}

/** Extracts a BSDC document code from either raw text or a `vf.bsdc.info.bd/?code=...` URL. */
export function extractCodeFromQr(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  try {
    const parsedUrl = new URL(trimmed);
    const q = parsedUrl.searchParams.get('code') ?? parsedUrl.searchParams.get('c');
    if (q && q.trim() !== '') return q.trim();
    const match = parsedUrl.pathname.match(/\/verify\/([^/?#]+)/i);
    if (match?.[1]) return decodeURIComponent(match[1]);
  } catch {
    /* Not a URL; treat as direct document code string. */
  }
  const parsed = parseDocCode(trimmed);
  return parsed.ok ? parsed.code : trimmed;
}

async function computeFileSha256Hex(file: File): Promise<string> {
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    if (typeof file.arrayBuffer === 'function') {
      file.arrayBuffer().then(resolve, reject);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) resolve(reader.result);
      else reject(new Error('Could not read file bytes.'));
    };
    reader.onerror = () => {
      reject(new Error('Could not read file bytes.'));
    };
    reader.readAsArrayBuffer(file);
  });
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 3D Spatial Emerald holographic verification shield displayed on valid documents. */
export function HolographicSeal({
  code,
  kindLabel,
}: {
  readonly code: string;
  readonly kindLabel: string;
}): ReactElement {
  return (
    <div
      className="kit-holo-shield"
      role="img"
      aria-label={`Verified authentic ${kindLabel} ${code}`}
    >
      <div className="kit-holo-badge">VERIFIED</div>
      <div className="kit-holo-meta">
        <strong>BSDC Authentic {kindLabel}</strong>
        <span className="kit-mono kit-small">{code}</span>
      </div>
    </div>
  );
}

/**
 * Zero-dependency camera + image QR scanner mirroring `main-site` `/verify`.
 * Uses the native `BarcodeDetector` API with clean fallback guidance when unavailable.
 */
export function QrScannerCard({
  onDetected,
}: {
  readonly onDetected: (code: string) => void;
}): ReactElement {
  const Detector = getBarcodeDetector();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const [scanning, setScanning] = useState(false);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [status, setStatus] = useState('');

  const stopCamera = (): void => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => {
      t.stop();
    });
    streamRef.current = null;
    setScanning(false);
  };

  useEffect(() => () => stopCamera(), []);

  const startCamera = async (nextFacing: 'environment' | 'user' = facing): Promise<void> => {
    if (!Detector) {
      setStatus('This browser does not support native QR detection. Type the code above instead.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('Camera access requires HTTPS and a camera-enabled device.');
      return;
    }
    stopCamera();
    setStatus('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacing },
        audio: false,
      });
      streamRef.current = stream;
      setScanning(true);
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play();
      }
      const detector = new Detector({ formats: ['qr_code'] });
      let lastTick = 0;
      const tick = (now: number): void => {
        if (!streamRef.current) return;
        if (now - lastTick >= 250 && videoRef.current && videoRef.current.readyState >= 2) {
          lastTick = now;
          void detector
            .detect(videoRef.current)
            .then((hits) => {
              const raw = hits[0]?.rawValue ?? '';
              const extracted = extractCodeFromQr(raw);
              if (extracted !== '') {
                stopCamera();
                onDetected(extracted);
              }
            })
            .catch(() => {
              /* Ignore single transient video frame read failure. */
            });
        }
        rafRef.current = window.requestAnimationFrame(tick);
      };
      rafRef.current = window.requestAnimationFrame(tick);
    } catch {
      stopCamera();
      setStatus('Camera permission was denied or no camera is available.');
    }
  };

  const scanImageFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    if (!Detector) {
      setStatus('Image QR scan is unavailable in this browser. Enter the code manually.');
      return;
    }
    setStatus('');
    try {
      const bitmap = await createImageBitmap(file);
      const detector = new Detector({ formats: ['qr_code'] });
      const hits = await detector.detect(bitmap);
      bitmap.close();
      const extracted = extractCodeFromQr(hits[0]?.rawValue ?? '');
      if (extracted === '') {
        setStatus('No QR code was found in that image.');
      } else {
        onDetected(extracted);
      }
    } catch {
      setStatus('Could not decode a QR code from that image.');
    }
  };

  return (
    <Card
      title="Scan a QR code"
      description="Scan a printed or on-screen BSDC QR code directly from your camera or from a saved screenshot. Video frames never leave this device."
    >
      <div className="kit-row">
        {!scanning ? (
          <Button
            type="button"
            variant="quiet"
            onClick={() => {
              void startCamera(facing);
            }}
          >
            Start camera scan
          </Button>
        ) : (
          <>
            <Button type="button" variant="quiet" onClick={stopCamera}>
              Stop camera
            </Button>
            <Button
              type="button"
              variant="quiet"
              onClick={() => {
                const flipped = facing === 'environment' ? 'user' : 'environment';
                setFacing(flipped);
                void startCamera(flipped);
              }}
            >
              Flip camera
            </Button>
          </>
        )}
        <label className="kit-btn kit-btn-small kit-btn-quiet" style={{ cursor: 'pointer' }}>
          Scan image file
          <input
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={(event) => {
              void scanImageFile(event.currentTarget.files?.[0]);
              event.currentTarget.value = '';
            }}
          />
        </label>
      </div>
      <video
        ref={videoRef}
        muted
        playsInline
        style={{
          display: scanning ? 'block' : 'none',
          width: '100%',
          maxHeight: 280,
          marginTop: 'var(--sp-3)',
          borderRadius: 'var(--r-md)',
          objectFit: 'cover',
          background: 'var(--c-term-bg)',
        }}
      />
      {status !== '' && (
        <p className="kit-small" style={{ marginTop: 'var(--sp-2)', color: 'var(--c-muted)' }}>
          {status}
        </p>
      )}
    </Card>
  );
}

/** Standalone local PDF SHA-256 fingerprint verifier (up to 25 MB, zero bytes uploaded). */
export function LocalPdfSha256Card(): ReactElement {
  const [expected, setExpected] = useState('');
  const [actual, setActual] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleFile = async (file: File | undefined): Promise<void> => {
    setError('');
    setActual('');
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      setError('Choose a PDF smaller than 25 MB.');
      return;
    }
    setBusy(true);
    try {
      setActual(await computeFileSha256Hex(file));
    } catch {
      setError('Could not hash this file in the current browser.');
    } finally {
      setBusy(false);
    }
  };

  const cleanExpected = expected
    .trim()
    .toLowerCase()
    .replace(/^sha256:/, '');
  const hasComparison = actual !== '' && /^[0-9a-f]{64}$/.test(cleanExpected);
  const matched = hasComparison && actual === cleanExpected;

  return (
    <Card
      title="Local PDF SHA-256 check"
      description="Hash any BSDC PDF right inside your browser (max 25 MB). Zero file bytes are uploaded."
    >
      <label className="kit-field">
        <span>Choose PDF file</span>
        <input
          type="file"
          accept=".pdf,application/pdf"
          onChange={(event) => {
            void handleFile(event.currentTarget.files?.[0]);
          }}
        />
      </label>
      <div style={{ marginTop: 'var(--sp-3)' }}>
        <Field
          label="Expected SHA-256 digest (optional, 64 hex chars)"
          placeholder="Paste the 64-character SHA-256 hash printed on the verification receipt"
          autoComplete="off"
          spellCheck={false}
          value={expected}
          onChange={(event) => {
            setExpected(event.target.value);
          }}
        />
      </div>
      {busy && <Loading label="Computing SHA-256 locally." />}
      {error !== '' && (
        <Banner tone="bad" title="Could not check file">
          <p className="kit-small">{error}</p>
        </Banner>
      )}
      {actual !== '' && !busy && (
        <p
          className="kit-mono kit-small"
          style={{ marginTop: 'var(--sp-3)', overflowWrap: 'anywhere' }}
        >
          SHA-256: {actual}
        </p>
      )}
      {hasComparison && !busy && (
        <Banner
          tone={matched ? 'ok' : 'bad'}
          title={matched ? 'SHA-256 exact match' : 'SHA-256 mismatch'}
        >
          <p className="kit-small">
            {matched
              ? 'This PDF is bit-for-bit identical to the supplied SHA-256 digest.'
              : 'This file does not match the supplied SHA-256 digest.'}
          </p>
        </Banner>
      )}
    </Card>
  );
}
