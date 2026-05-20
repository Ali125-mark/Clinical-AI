import React, { useEffect, useRef } from "react";
import { Animated, StyleSheet, View, Text, Platform } from "react-native";

const BAR_COUNT = 28;
const BAR_MIN_H = 4;
const BAR_MAX_H = 36;

interface WaveformVisualizerProps {
  isRecording: boolean;
  isTranscribing: boolean;
  duration: number;
  color: string;
  transcribingColor: string;
  analyserRef?: React.MutableRefObject<AnalyserNode | null>;
}

function formatDuration(s: number) {
  const m = Math.floor(s / 60).toString().padStart(2, "0");
  const sec = (s % 60).toString().padStart(2, "0");
  return `${m}:${sec}`;
}

export function WaveformVisualizer({
  isRecording,
  isTranscribing,
  duration,
  color,
  transcribingColor,
  analyserRef,
}: WaveformVisualizerProps) {
  const bars = useRef<Animated.Value[]>(
    Array.from({ length: BAR_COUNT }, () => new Animated.Value(BAR_MIN_H))
  ).current;
  const loopsRef = useRef<Animated.CompositeAnimation[]>([]);
  const rafRef = useRef<number | null>(null);

  // ── Web: real audio-reactive waveform via AnalyserNode ───────────────────
  useEffect(() => {
    if (Platform.OS !== "web") return;
    if (!isRecording) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      bars.forEach((b) => Animated.spring(b, { toValue: BAR_MIN_H, useNativeDriver: false, speed: 12, bounciness: 0 }).start());
      return;
    }

    const tick = () => {
      const analyser = analyserRef?.current;
      if (analyser) {
        const data = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(data);
        // Map frequency bins → bars
        const step = Math.floor(data.length / BAR_COUNT);
        bars.forEach((b, i) => {
          const bin = data[i * step] ?? 0;
          const h = BAR_MIN_H + (BAR_MAX_H - BAR_MIN_H) * (bin / 255);
          Animated.spring(b, { toValue: h, useNativeDriver: false, speed: 20, bounciness: 1 }).start();
        });
      } else {
        // Fallback simulated while analyser not ready
        bars.forEach((b, i) => {
          const h = BAR_MIN_H + (BAR_MAX_H - BAR_MIN_H) * (0.2 + 0.8 * Math.abs(Math.sin(Date.now() / 300 + i * 0.5)));
          Animated.spring(b, { toValue: h, useNativeDriver: false, speed: 16, bounciness: 0 }).start();
        });
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [isRecording]);

  // ── Native: staggered sine-wave animation ────────────────────────────────
  useEffect(() => {
    if (Platform.OS === "web") return;
    if (isRecording) {
      loopsRef.current = bars.map((anim, i) => {
        const delay = (i / BAR_COUNT) * 300;
        const speed = 350 + Math.sin(i * 1.2) * 120;
        const maxH = BAR_MIN_H + (BAR_MAX_H - BAR_MIN_H) * (0.3 + 0.7 * Math.abs(Math.sin(i * 0.8)));
        const loop = Animated.loop(
          Animated.sequence([
            Animated.delay(delay),
            Animated.spring(anim, { toValue: maxH, useNativeDriver: false, speed: 8, bounciness: 2 }),
            Animated.timing(anim, { toValue: BAR_MIN_H + 3, duration: speed, useNativeDriver: false }),
          ])
        );
        loop.start();
        return loop;
      });
    } else {
      loopsRef.current.forEach((l) => l.stop());
      loopsRef.current = [];
      bars.forEach((b) => Animated.spring(b, { toValue: BAR_MIN_H, useNativeDriver: false, speed: 12, bounciness: 0 }).start());
    }
    return () => { loopsRef.current.forEach((l) => l.stop()); };
  }, [isRecording]);

  const activeColor = isTranscribing ? transcribingColor : color;

  return (
    <View style={styles.container}>
      {isTranscribing ? (
        <View style={styles.transcribingRow}>
          {[0, 1, 2].map((i) => <TranscribingDot key={i} color={activeColor} delay={i * 150} />)}
          <Text style={[styles.label, { color: activeColor }]}>جارٍ التحويل...</Text>
        </View>
      ) : (
        <>
          <View style={styles.barsRow}>
            {bars.map((anim, i) => (
              <Animated.View
                key={i}
                style={[styles.bar, { height: anim, backgroundColor: activeColor, opacity: 0.6 + 0.4 * Math.abs(Math.sin(i * 0.6)) }]}
              />
            ))}
          </View>
          <Text style={[styles.timer, { color: activeColor }]}>{formatDuration(duration)}</Text>
        </>
      )}
    </View>
  );
}

function TranscribingDot({ color, delay }: { color: string; delay: number }) {
  const opacity = useRef(new Animated.Value(0.2)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(opacity, { toValue: 1, duration: 300, useNativeDriver: false }),
        Animated.timing(opacity, { toValue: 0.2, duration: 400, useNativeDriver: false }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, []);
  return <Animated.View style={[styles.dot, { backgroundColor: color, opacity }]} />;
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 8, paddingHorizontal: 8, minHeight: 44 },
  barsRow: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 3, height: BAR_MAX_H + 8 },
  bar: { width: 3, borderRadius: 2, minHeight: BAR_MIN_H },
  timer: { fontSize: 13, fontWeight: "700", minWidth: 38, textAlign: "right" },
  transcribingRow: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  label: { fontSize: 14, fontWeight: "600" },
});
