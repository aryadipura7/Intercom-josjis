import React, { useEffect, useRef, useState } from "react";
import {
  BroadcastIntercomTransport,
  CHANNELS,
  type Channel,
  type ConnState,
  type IntercomTransport,
  type Packet,
} from "./src/intercom/transport";
import { WebRtcIntercomTransport } from "./src/intercom/webrtcTransport";
import { Platform, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { StatusBar } from "expo-status-bar";



export default function App() {
  const [deviceName, setDeviceName] = useState("Unit-01");
  const [channel, setChannel] = useState("Kanal 1");
  const [isMuted, setIsMuted] = useState(true);
  const [micLevel, setMicLevel] = useState(0);
  const [remoteTalking, setRemoteTalking] = useState("");
  const [micError, setMicError] = useState("");
  const [message, setMessage] = useState("");
  const [filterByChannel, setFilterByChannel] = useState(false);
  const [logs, setLogs] = useState<string[]>(["[Kanal 1] Siap. Tekan Nyalakan Mic untuk Open Mic."]);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
    const lastVoiceSentRef = useRef<number>(0);
  const clearRemoteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isStartingMicRef = useRef(false);
  const isMutedRef = useRef(true);

  const deviceRef = useRef(deviceName);
  const channelRef = useRef(channel);
  useEffect(() => {
    deviceRef.current = deviceName;
  }, [deviceName]);
  useEffect(() => {
    channelRef.current = channel;
    transportRef.current?.joinChannel(channel as Channel, deviceRef.current);
  }, [channel]);
  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  const nowTime = () =>
    new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  const addLog = (ch: string, text: string, time = nowTime()) => {
    setLogs((p) => [`[${time}] [${ch}] ${text}`, ...p.slice(0, 49)]);
  };

  const transportRef = useRef<IntercomTransport | null>(null);
  const [connState, setConnState] = useState<ConnState>("disconnected");

  useEffect(() => {
    const signalingUrl = process.env.EXPO_PUBLIC_SIGNALING_URL?.trim();
    const transport = signalingUrl
      ? new WebRtcIntercomTransport({ signalingUrl })
      : new BroadcastIntercomTransport("intercom-josjis-room");
    transportRef.current = transport;
    const offState = transport.onConnState(setConnState);
    const remoteAudioEls = new Map<string, HTMLAudioElement>();
    const webrtcTransport =
      transport instanceof WebRtcIntercomTransport ? transport : null;

    const offAudio = webrtcTransport
      ? webrtcTransport.onRemoteAudio((peerId, stream) => {
          if (typeof document === "undefined") return;
          let el = remoteAudioEls.get(peerId);
          if (!el) {
            el = document.createElement("audio");
            el.autoplay = true;
            el.setAttribute("playsinline", "true");
            document.body.appendChild(el);
            remoteAudioEls.set(peerId, el);
          }
          el.srcObject = stream;
          void el.play().catch(() => {});
        })
      : () => {};
    transport.joinChannel(channelRef.current as Channel, deviceRef.current);
    const offPacket = transport.onPacket((pkt: Packet) => {
      if (!pkt || pkt.sender === deviceRef.current) return;

      if (pkt.type === "msg") {
        addLog(pkt.channel, `${pkt.sender}: ${pkt.text}`, pkt.time);
      } else if (pkt.type === "presence") {
        addLog(pkt.channel, `${pkt.sender} ${pkt.status === "LIVE" ? "Open Mic" : "Bisu"}`, pkt.time);
      } else if (pkt.type === "voice" && pkt.channel === channelRef.current && pkt.level > 12) {
        setRemoteTalking(`${pkt.sender} lagi bicara (${pkt.level}%)`);
        if (clearRemoteTimerRef.current) clearTimeout(clearRemoteTimerRef.current);
        clearRemoteTimerRef.current = setTimeout(() => setRemoteTalking(""), 900);
      }
    });

    return () => {
      offAudio();
      remoteAudioEls.forEach((el) => {
        el.srcObject = null;
        el.remove();
      });
      remoteAudioEls.clear();
      offPacket();
      offState();
      transport.dispose();
      transportRef.current = null;
    };
  }, []);

  const stopMic = () => {
    if (rafRef.current !== null && Platform.OS === "web") {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      if (transportRef.current instanceof WebRtcIntercomTransport) {
      transportRef.current.attachLocalStream(null);
    }
    streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    isStartingMicRef.current = false;
    setMicLevel(0);
  };

  const startMic = async () => {
    if (isStartingMicRef.current || streamRef.current) return;
    isStartingMicRef.current = true;
    setMicError("");
    if (Platform.OS !== "web" || !navigator.mediaDevices?.getUserMedia) {
      setMicError("Mic aktif di browser web saja.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      streamRef.current = stream;
      if (transportRef.current instanceof WebRtcIntercomTransport) {
        transportRef.current.attachLocalStream(stream);
      }
      audioCtxRef.current = ctx;
      isStartingMicRef.current = false;

      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((a, b) => a + b, 0) / data.length;
        const lvl = Math.max(0, Math.min(100, Math.round((avg / 90) * 100)));
        setMicLevel(lvl);

        const now = Date.now();
        if (lvl > 12 && now - lastVoiceSentRef.current > 220) {
          lastVoiceSentRef.current = now;
          transportRef.current?.sendVoiceLevel(channelRef.current as Channel, deviceRef.current, lvl);
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();

      const t = nowTime();
      addLog(channelRef.current, `${deviceRef.current} Open Mic aktif`, t);
      transportRef.current?.sendPresence(channelRef.current as Channel, deviceRef.current, "LIVE", t);
    } catch {
      isStartingMicRef.current = false;
      setIsMuted(true);
      setMicError("Izin mic ditolak atau browser belum mengizinkan mic.");
      addLog(channelRef.current, "Gagal menyalakan mic (cek izin browser)");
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

  const toggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    if (next) {
      const t = nowTime();
      addLog(channel, `${deviceName} Bisu`, t);
      transportRef.current?.sendPresence(channel as Channel, deviceName, "MUTE", t);
    }
  };

  const sendMsg = () => {
    const c = message.trim();
    if (!c) return;
    const t = nowTime();
    addLog(channel, `${deviceName}: ${c}`, t);
    transportRef.current?.sendText(channel as Channel, deviceName, c, t);
    setMessage("");
  };

  const visibleLogs = logs.filter((l) => !filterByChannel || l.includes(`[${channel}]`));

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="dark" />
      <View style={styles.container}>
        <Text style={styles.title}>Intercom Lokal</Text>

        <View style={[styles.banner, isMuted ? styles.muted : styles.live]}>
          <Text style={styles.bannerTitle}>{isMuted ? "● BISU" : "● LIVE / OPEN MIC"}</Text>
          <Text style={styles.bannerSub}>
            {channel} • Level Mic: {micLevel}%
          </Text>
          <View style={styles.meterBg}>
            <View style={[styles.meterFill, { width: `${micLevel}%` }]} />
          </View>
          {remoteTalking ? <Text style={styles.remoteText}>{remoteTalking}</Text> : null}
          {micError ? <Text style={styles.errText}>{micError}</Text> : null}
          <Pressable style={styles.btn} onPress={toggleMute}>
            <Text style={styles.btnText}>{isMuted ? "Nyalakan Mic" : "Bisukan (Mute)"}</Text>
          </Pressable>
        </View>

        <Text style={styles.label}>Nama Perangkat</Text>
        <TextInput style={styles.input} value={deviceName} onChangeText={setDeviceName} />

        <Text style={styles.label}>Pilih Saluran</Text>
        <View style={styles.row}>
          {CHANNELS.map((item) => {
            const active = item === channel;
            return (
              <Pressable
                key={item}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => {
                  setChannel(item);
                  addLog(item, `Pindah ke ${item}`);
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
          {visibleLogs.map((l, i) => (
            <Text key={i} style={styles.log}>
              {l}
            </Text>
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
  remoteText: { fontSize: 12, color: "#065f46", fontWeight: "700" },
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
  filterText: { fontSize: 13, fontWeight: "600", color: "#2563eb" },
  clear: { fontSize: 13, fontWeight: "600", color: "#dc2626" },
  box: { flex: 1, backgroundColor: "#fff", borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 10, padding: 10 },
  log: { fontSize: 13, color: "#1f2937", marginBottom: 6 },
});
