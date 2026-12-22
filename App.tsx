import React, { useEffect, useRef, useState } from "react";
import { Platform, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { StatusBar } from "expo-status-bar";

const CHANNELS = ["Kanal 1", "Kanal 2", "Kanal 3"];

export default function App() {
  const [deviceName, setDeviceName] = useState("Unit-01");
  const [channel, setChannel] = useState("Kanal 1");
  const [isMuted, setIsMuted] = useState(true);
  const [micLevel, setMicLevel] = useState(0);
  const [micError, setMicError] = useState("");
  const [message, setMessage] = useState("");
  const [logs, setLogs] = useState<string[]>(["Siap. Tekan Nyalakan Mic untuk tes Open Mic."]);
  const [filterByChannel, setFilterByChannel] = useState(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const addLog = (t: string) => {
    const time = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    setLogs((p) => [`[${time}] ${t}`, ...p.slice(0, 29)]);
  };

  const stopMic = () => {
    if (rafRef.current !== null && Platform.OS === "web") {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setMicLevel(0);
  };

  const startMic = async () => {
    setMicError("");
    if (Platform.OS !== "web" || !navigator.mediaDevices?.getUserMedia) {
      setMicError("Mic aktif di browser web saja.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      streamRef.current = stream;
      audioCtxRef.current = ctx;

      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((a, b) => a + b, 0) / data.length;
        setMicLevel(Math.min(100, Math.round((avg / 140) * 100)));
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
      addLog(`${deviceName} Open Mic aktif di ${channel}`);
    } catch {
      setIsMuted(true);
      setMicError("Izin mic ditolak atau browser belum HTTPS/izinkan mic.");
      addLog("Gagal menyalakan mic (cek izin browser)");
    }
  };

  useEffect(() => {
    if (!isMuted) {
      startMic();
    } else {
      stopMic();
    }
    return () => stopMic();
  }, [isMuted]);

  const sendMsg = () => {
    const c = message.trim();
    if (!c) return;
    addLog(`${deviceName} -> ${channel}: ${c}`);
    setMessage("");
  };

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="dark" />
      <View style={styles.container}>
        <Text style={styles.title}>Intercom Lokal</Text>
        <View style={[styles.banner, isMuted ? styles.muted : styles.live]}>
          <Text style={styles.bannerTitle}>{isMuted ? "● MUTE" : "● LIVE / OPEN MIC"}</Text>
          <Text style={styles.bannerSub}>{channel} • Level Mic: {micLevel}%</Text>
          <View style={styles.meterBg}>
            <View style={[styles.meterFill, { width: `${micLevel}%` }]} />
          </View>
          {micError ? <Text style={styles.errText}>{micError}</Text> : null}
          <Pressable
            style={styles.btn}
            onPress={() => {
              const next = !isMuted;
              setIsMuted(next);
              if (next) addLog(`${deviceName} Mute`);
            }}
          >
            <Text style={styles.btnText}>{isMuted ? "Nyalakan Mic" : "Bisukan (Mute)"}</Text>
          </Pressable>
        </View>
        <Text style={styles.label}>Nama Perangkat</Text>
        <TextInput style={styles.input} value={deviceName} onChangeText={setDeviceName} />
        <Text style={styles.label}>Pilih Kanal</Text>
        <View style={styles.row}>
          {CHANNELS.map((item) => {
            const active = item === channel;
            return (
              <Pressable
                key={item}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => {
                  setChannel(item);
                  addLog(`Pindah ke ${item}`);
                }}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{item}</Text>
              </Pressable>
            );
          })}
        </View>
        <View style={styles.row}>
          <TextInput
            style={[styles.input, styles.flex1]}
            value={message}
            onChangeText={setMessage}
            placeholder={`Pesan ke ${channel}...`}
            onSubmitEditing={sendMsg}
          />
          <Pressable style={styles.send} onPress={sendMsg}>
            <Text style={styles.btnText}>Kirim</Text>
          </Pressable>
        </View>
        <View style={styles.rowBetween}>
          <Text style={styles.label}>Riwayat</Text>
          <View style={styles.row}>
            <Pressable onPress={() => setFilterByChannel((v) => !v)}>
              <Text style={styles.filterText}>{filterByChannel ? `Filter: ${channel}` : "Semua Kanal"}</Text>
            </Pressable>
            <Pressable onPress={() => setLogs([])}>
              <Text style={styles.clear}>Hapus Log</Text>
            </Pressable>
          </View>
        </View>
        <ScrollView style={styles.box}>
          {logs.filter((l) => !filterByChannel || l.includes(channel)).map((l, i) => (
            <Text key={i} style={styles.log}>{l}</Text>
          ))}
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#f4f6f8" },
  container: { flex: 1, padding: 18, gap: 10 },
  title: { fontSize: 24, fontWeight: "700", color: "#111827" },
  banner: { borderRadius: 14, padding: 16, gap: 8 },
  live: { backgroundColor: "#dcfce7", borderWidth: 1, borderColor: "#16a34a" },
  muted: { backgroundColor: "#fee2e2", borderWidth: 1, borderColor: "#dc2626" },
  bannerTitle: { fontSize: 16, fontWeight: "800", color: "#111827" },
  bannerSub: { fontSize: 13, color: "#374151" },
  meterBg: { height: 10, backgroundColor: "#e5e7eb", borderRadius: 999, overflow: "hidden" },
  meterFill: { height: "100%", backgroundColor: "#16a34a" },
  errText: { fontSize: 12, color: "#991b1b", fontWeight: "600" },
  btn: { alignSelf: "flex-start", backgroundColor: "#111827", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8 },
  btnText: { color: "#fff", fontWeight: "700" },
  label: { fontSize: 13, fontWeight: "600", color: "#374151" },
  flex1: { flex: 1 },
  input: { backgroundColor: "#fff", borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
  row: { flexDirection: "row", gap: 8, alignItems: "center" },
  chip: { flex: 1, backgroundColor: "#fff", borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 10, paddingVertical: 10, alignItems: "center" },
  chipActive: { backgroundColor: "#111827", borderColor: "#111827" },
  chipText: { fontWeight: "600", color: "#111827" },
  chipTextActive: { color: "#fff" },
  send: { backgroundColor: "#2563eb", borderRadius: 10, paddingHorizontal: 18, paddingVertical: 12 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  clear: { fontSize: 13, fontWeight: "600", color: "#dc2626" },
  filterText: { fontSize: 13, fontWeight: "600", color: "#2563eb" },
  box: { flex: 1, backgroundColor: "#fff", borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 10, padding: 10 },
  log: { fontSize: 13, color: "#1f2937", marginBottom: 6 },
});
