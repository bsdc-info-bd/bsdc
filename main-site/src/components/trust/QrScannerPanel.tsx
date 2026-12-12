import { Camera, CameraOff, Flashlight, ImageUp, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card } from '@/design-system';

interface DetectedBarcode {
  readonly rawValue?: string;
}

interface BrowserBarcodeDetector {
  detect: (source: ImageBitmapSource) => Promise<DetectedBarcode[]>;
}

type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BrowserBarcodeDetector;

function getBarcodeDetectorCtor(): BarcodeDetectorCtor | null {
  if (typeof window === 'undefined') return null;
  const host = window as unknown as { BarcodeDetector?: BarcodeDetectorCtor };
  return host.BarcodeDetector ?? null;
}

interface TorchCapabilities extends MediaTrackCapabilities {
  torch?: boolean;
}

export interface QrScannerPanelProps {
  readonly onDetected: (rawText: string) => void;
}

/**
 * Interactive Web Camera & Image QR Scanner matching Android `QrCameraScannerCard.kt`.
 * Uses the native zero-dependency `BarcodeDetector` API (with camera switch,
 * torch toggle when supported by hardware, image-file QR upload, and clear
 * manual fallback guidance on browsers without `BarcodeDetector`).
 */
export function QrScannerPanel({ onDetected }: QrScannerPanelProps) {
  const { i18n } = useTranslation();
  const bn = i18n.language === 'bn';
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;

  const [detectorAvailable] = useState<boolean>(() => getBarcodeDetectorCtor() !== null);
  const [active, setActive] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setActive(false);
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user') => {
      stopCamera();
      setErrorMsg(null);
      const Ctor = getBarcodeDetectorCtor();
      if (!Ctor) {
        setErrorMsg(
          bn
            ? 'এই ব্রাউজারে সরাসরি BarcodeDetector উপলব্ধ নয়। Chrome/Edge ব্যবহার করুন অথবা কোড ট্যাবে কোডটি টাইপ করুন।'
            : 'Live BarcodeDetector QR scanning is unavailable in this browser. Use Chrome/Edge or enter the code manually in Tab 1.',
        );
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setErrorMsg(
          bn
            ? 'এই ডিভাইসে ক্যামেরা অ্যাক্সেস পাওয়া যায়নি।'
            : 'Camera access is unavailable on this device or insecure context.',
        );
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: mode } },
          audio: false,
        });
        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as TorchCapabilities;
          setTorchSupported(Boolean(caps.torch));
        }
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play();
        }
        setActive(true);
        const detector = new Ctor({ formats: ['qr_code'] });

        const tick = async () => {
          const el = videoRef.current;
          if (!el || !streamRef.current) return;
          if (el.readyState >= 2) {
            try {
              const hits = await detector.detect(el);
              const hit = hits.find((item) => (item.rawValue ?? '').trim().length > 0);
              if (hit?.rawValue) {
                stopCamera();
                onDetectedRef.current(hit.rawValue.trim());
                return;
              }
            } catch {
              // Skip individual frame errors cleanly.
            }
          }
          rafRef.current = window.requestAnimationFrame(() => {
            void tick();
          });
        };
        rafRef.current = window.requestAnimationFrame(() => {
          void tick();
        });
      } catch {
        stopCamera();
        setErrorMsg(
          bn
            ? 'ক্যামেরার অনুমতি দেওয়া হয়নি বা ক্যামেরা অন্য অ্যাপ ব্যবহার করছে।'
            : 'Camera permission was denied or the camera is currently in use.',
        );
      }
    },
    [bn, stopCamera],
  );

  const toggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  }, [torchOn]);

  const handleImageFile = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      setErrorMsg(null);
      const Ctor = getBarcodeDetectorCtor();
      if (!Ctor) {
        setErrorMsg(
          bn
            ? 'ছবি থেকে QR পড়ার জন্য ব্রাউজারে BarcodeDetector সাপোর্ট প্রয়োজন।'
            : 'Your browser does not support BarcodeDetector for QR image scanning.',
        );
        return;
      }
      try {
        const bitmap = await createImageBitmap(file);
        try {
          const detector = new Ctor({ formats: ['qr_code'] });
          const hits = await detector.detect(bitmap);
          const hit = hits.find((item) => (item.rawValue ?? '').trim().length > 0);
          if (hit?.rawValue) {
            onDetectedRef.current(hit.rawValue.trim());
          } else {
            setErrorMsg(
              bn
                ? 'এই ছবিতে কোনো বৈধ QR কোড পাওয়া যায়নি।'
                : 'No QR code was detected in the selected image.',
            );
          }
        } finally {
          bitmap.close();
        }
      } catch {
        setErrorMsg(
          bn
            ? 'ছবিটি পড়া যায়নি। অন্য ছবি চেষ্টা করুন।'
            : 'Could not decode the selected image file.',
        );
      }
    },
    [bn],
  );

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-text">
            {bn ? 'লাইভ QR কোড স্ক্যানার' : 'Live QR Code Scanner'}
          </h2>
          <p className="text-xs text-muted">
            {bn
              ? 'সনদপত্র, স্টাফ আইডি কার্ড, নোটিশ বা রিপোর্টের QR কোড ক্যামেরার সামনে ধরুন।'
              : 'Point your camera at any BSDC certificate, staff ID, notice, or performance report QR code.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!active ? (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                void startCamera(facingMode);
              }}
            >
              <Camera size={15} aria-hidden="true" />
              {bn ? 'ক্যামেরা চালু করুন' : 'Start camera'}
            </Button>
          ) : (
            <>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  const next = facingMode === 'environment' ? 'user' : 'environment';
                  setFacingMode(next);
                  void startCamera(next);
                }}
              >
                <RefreshCw size={14} aria-hidden="true" />
                {bn ? 'ক্যামেরা বদলান' : 'Flip'}
              </Button>
              {torchSupported ? (
                <Button
                  type="button"
                  size="sm"
                  variant={torchOn ? 'primary' : 'secondary'}
                  onClick={() => {
                    void toggleTorch();
                  }}
                >
                  <Flashlight size={14} aria-hidden="true" />
                  {bn
                    ? torchOn
                      ? 'ফ্ল্যাশ বন্ধ'
                      : 'ফ্ল্যাশ চালু'
                    : torchOn
                      ? 'Torch on'
                      : 'Torch'}
                </Button>
              ) : null}
              <Button type="button" size="sm" variant="outline" onClick={stopCamera}>
                <CameraOff size={14} aria-hidden="true" />
                {bn ? 'বন্ধ করুন' : 'Stop'}
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="relative overflow-hidden rounded-2xl border border-border bg-surface-2">
        <video
          ref={videoRef}
          playsInline
          muted
          className={active ? 'aspect-video w-full object-cover' : 'hidden'}
        />
        {!active ? (
          <div className="flex aspect-video flex-col items-center justify-center gap-2 p-6 text-center">
            <Camera size={28} className="text-muted" aria-hidden="true" />
            <p className="text-sm font-medium text-text">
              {detectorAvailable
                ? bn
                  ? 'স্ক্যান শুরু করতে “ক্যামেরা চালু করুন” বাটনে চাপ দিন'
                  : 'Press "Start camera" to scan a QR code locally'
                : bn
                  ? 'এই ব্রাউজারে নেটিভ QR স্ক্যানিং সাপোর্ট নেই'
                  : 'Native BarcodeDetector scanning is not supported in this browser'}
            </p>
            <p className="text-xs text-muted">
              {bn
                ? 'কোনো ভিডিও বা ছবি সার্ভারে আপলোড হয় না — সম্পূর্ণ যাচাই ব্রাউজারে হয়।'
                : 'Zero video frames or images leave your device.'}
            </p>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-2 px-3 py-2.5">
        <span className="text-xs text-muted">
          {bn ? 'অথবা QR কোডের ছবি নির্বাচন করুন:' : 'Or scan a QR code from a saved image:'}
        </span>
        <label className="fab-tap inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-text hover:border-primary">
          <ImageUp size={14} aria-hidden="true" />
          {bn ? 'ছবি বাছাই করুন' : 'Scan image file'}
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              void handleImageFile(file);
              event.target.value = '';
            }}
          />
        </label>
      </div>

      {errorMsg ? <Alert tone="warning" title={errorMsg} /> : null}
    </Card>
  );
}
