import { useCallback, useEffect, useRef, useState } from 'react';

interface BrowserSpeechRecognitionAlternative {
  readonly transcript: string;
}

interface BrowserSpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly 0?: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  readonly resultIndex: number;
  readonly results: ArrayLike<BrowserSpeechRecognitionResult>;
}

interface BrowserSpeechRecognitionErrorEvent {
  readonly error?: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

export type VoiceSearchError =
  | null
  | 'unsupported'
  | 'not-allowed'
  | 'no-speech'
  | 'network'
  | 'unknown';

export interface UseVoiceSearchOptions {
  /** Active UI locale (`'bn'` resolves to `'bn-BD'`, `'en'` to `'en-US'`). */
  readonly language: 'bn' | 'en';
  /** Fired whenever a final transcript segment completes. */
  readonly onTranscript: (text: string) => void;
}

export interface UseVoiceSearchResult {
  readonly supported: boolean;
  readonly listening: boolean;
  readonly interimTranscript: string;
  readonly error: VoiceSearchError;
  readonly start: () => void;
  readonly stop: () => void;
  readonly toggle: () => void;
  readonly clearError: () => void;
}

function resolveSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const host = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return host.SpeechRecognition ?? host.webkitSpeechRecognition ?? null;
}

/**
 * Reusable Web Speech API voice-search hook with automatic `bn-BD` / `en-US`
 * language matching, live interim transcript output, permission error codes,
 * and graceful fallback when the browser lacks `SpeechRecognition`.
 */
export function useVoiceSearch({
  language,
  onTranscript,
}: UseVoiceSearchOptions): UseVoiceSearchResult {
  const [supported] = useState<boolean>(() => resolveSpeechRecognitionCtor() !== null);
  const [listening, setListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [error, setError] = useState<VoiceSearchError>(null);
  const instanceRef = useRef<BrowserSpeechRecognition | null>(null);
  const callbackRef = useRef(onTranscript);
  callbackRef.current = onTranscript;

  const stop = useCallback(() => {
    const active = instanceRef.current;
    if (active) {
      try {
        active.stop();
      } catch {
        // Ignore invalid-state stop calls when already ended.
      }
      instanceRef.current = null;
    }
    setListening(false);
    setInterimTranscript('');
  }, []);

  const start = useCallback(() => {
    const Ctor = resolveSpeechRecognitionCtor();
    if (!Ctor) {
      setError('unsupported');
      return;
    }
    stop();
    setError(null);
    setInterimTranscript('');

    try {
      const rec = new Ctor();
      rec.lang = language === 'bn' ? 'bn-BD' : 'en-US';
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;

      rec.onstart = () => {
        setListening(true);
      };

      rec.onresult = (event) => {
        let finalText = '';
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const item = event.results[i];
          const text = item?.[0]?.transcript ?? '';
          if (item?.isFinal) {
            finalText += text;
          } else {
            interim += text;
          }
        }
        setInterimTranscript(interim.trim());
        const cleanFinal = finalText.trim();
        if (cleanFinal.length > 0) {
          callbackRef.current(cleanFinal);
          setInterimTranscript('');
        }
      };

      rec.onerror = (event) => {
        const code = event.error ?? '';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setError('not-allowed');
        } else if (code === 'no-speech') {
          setError('no-speech');
        } else if (code === 'network') {
          setError('network');
        } else if (code !== 'aborted') {
          setError('unknown');
        }
        setListening(false);
        setInterimTranscript('');
      };

      rec.onend = () => {
        setListening(false);
        setInterimTranscript('');
        instanceRef.current = null;
      };

      instanceRef.current = rec;
      rec.start();
    } catch {
      setError('unknown');
      setListening(false);
    }
  }, [language, stop]);

  const toggle = useCallback(() => {
    if (listening) {
      stop();
    } else {
      start();
    }
  }, [listening, start, stop]);

  const clearError = useCallback(() => setError(null), []);

  useEffect(() => {
    return () => {
      const active = instanceRef.current;
      if (active) {
        try {
          active.abort();
        } catch {
          // Ignore unmount abort errors.
        }
        instanceRef.current = null;
      }
    };
  }, []);

  return {
    supported,
    listening,
    interimTranscript,
    error,
    start,
    stop,
    toggle,
    clearError,
  };
}
