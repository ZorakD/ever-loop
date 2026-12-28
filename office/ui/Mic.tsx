import { Mic, MicOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { normalizeVoiceTranscript } from "./es.ts";
import { playClick } from "./sound.ts";

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SpeechCtor = new () => SpeechRecognitionLike;

function getSpeechCtor(): SpeechCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * Botón reutilizable de dictado por voz (Web Speech API, gratis y directo en Chrome/Edge).
 * Transcribe español colombiano (es-CO) + spanglish natural directo al campo que elijas.
 */
export function MicButton({
  onText,
  label = "Dictar por voz",
  compact = false,
}: {
  onText(spoken: string): void;
  label?: string;
  compact?: boolean;
}) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  useEffect(() => {
    setSupported(Boolean(getSpeechCtor()));
    return () => {
      try {
        recRef.current?.stop();
      } catch {
        // Ignore stop errors on unmount.
      }
    };
  }, []);

  if (!supported) return null;

  const toggle = () => {
    playClick();
    setError(null);
    if (listening) {
      try {
        recRef.current?.stop();
      } catch {
        // Ignore.
      }
      setListening(false);
      return;
    }

    const Ctor = getSpeechCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "es-CO";
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (e) => {
      const pieces: string[] = [];
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res?.isFinal && res[0]?.transcript) pieces.push(res[0].transcript.trim());
      }
      const text = normalizeVoiceTranscript(pieces.join(" "));
      if (text) onTextRef.current(text);
    };
    rec.onerror = (e) => {
      if (e.error !== "no-speech" && e.error !== "aborted") {
        setError(e.error === "not-allowed" ? "Permite el micrófono en Chrome" : `Error de voz: ${e.error}`);
      }
      setListening(false);
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  };

  return (
    <button
      type="button"
      className="mic-btn"
      data-listening={listening}
      data-compact={compact}
      aria-pressed={listening}
      aria-label={listening ? "Detener dictado" : label}
      title={error ?? (listening ? "Escuchando... clic para detener" : label)}
      onClick={toggle}
    >
      {listening ? <MicOff size={15} aria-hidden /> : <Mic size={15} aria-hidden />}
      {!compact && <span>{listening ? "Escuchando..." : label}</span>}
    </button>
  );
}
