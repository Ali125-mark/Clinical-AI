import { useRef, useState, useCallback, useEffect } from "react";

interface SpeechRecognitionEvent {
  results: SpeechRecognitionResultList;
  resultIndex: number;
}

interface SpeechRecognitionErrorEvent {
  error: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
}

function getSpeechRecognition(): (new () => SpeechRecognitionInstance) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition as (new () => SpeechRecognitionInstance)) ||
    (w.webkitSpeechRecognition as (new () => SpeechRecognitionInstance)) ||
    null;
}

export function useWebSpeechRecognition() {
  const [isListening, setIsListening] = useState(false);
  const [interimText, setInterimText] = useState("");
  const recognizerRef = useRef<SpeechRecognitionInstance | null>(null);
  const finalTextRef = useRef("");
  const onDoneRef = useRef<((text: string) => void) | null>(null);

  const isSupported = !!getSpeechRecognition();

  const start = useCallback((onDone: (text: string) => void) => {
    const SpeechRec = getSpeechRecognition();
    if (!SpeechRec) return false;

    finalTextRef.current = "";
    onDoneRef.current = onDone;

    const rec = new SpeechRec();
    rec.lang = "ar-SA";
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => setIsListening(true);

    rec.onresult = (event: SpeechRecognitionEvent) => {
      let interim = "";
      let final = finalTextRef.current;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) {
          final += result[0].transcript + " ";
        } else {
          interim += result[0].transcript;
        }
      }
      finalTextRef.current = final;
      setInterimText(interim);
    };

    rec.onerror = () => {
      setIsListening(false);
      setInterimText("");
    };

    rec.onend = () => {
      setIsListening(false);
      setInterimText("");
      const text = finalTextRef.current.trim();
      if (text && onDoneRef.current) {
        onDoneRef.current(text);
      }
    };

    recognizerRef.current = rec;
    rec.start();
    return true;
  }, []);

  const stop = useCallback(() => {
    recognizerRef.current?.stop();
  }, []);

  const cancel = useCallback(() => {
    onDoneRef.current = null;
    recognizerRef.current?.abort();
    setIsListening(false);
    setInterimText("");
    finalTextRef.current = "";
  }, []);

  useEffect(() => {
    return () => { recognizerRef.current?.abort(); };
  }, []);

  return { isSupported, isListening, interimText, start, stop, cancel };
}
