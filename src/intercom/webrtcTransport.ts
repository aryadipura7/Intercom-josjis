import { Platform } from "react-native";
import type { Channel, ConnState, IntercomTransport, Packet, TransportMode } from "./transport";

export interface WebRtcTransportConfig { signalingUrl: string; roomPrefix?: string; iceServers?: RTCIceServer[]; }
type SignalMsg =
  | { type: "join"; room: string; peerId: string; sender: string }
  | { type: "leave"; room: string; peerId: string }
  | { type: "packet"; room: string; peerId: string; packet: Packet }
  | { type: "offer" | "answer"; room: string; from: string; to: string; sdp: RTCSessionDescriptionInit }
  | { type: "ice"; room: string; from: string; to: string; candidate: RTCIceCandidateInit };

export class WebRtcIntercomTransport implements IntercomTransport {
  readonly mode: TransportMode = "webrtc";
  private readonly peerId = `peer-${Math.random().toString(36).slice(2, 10)}`;
  private ws: WebSocket | null = null;
  private room: string | null = null;
  private channel: Channel | null = null;
  private localStream: MediaStream | null = null;
  private peers = new Map<string, RTCPeerConnection>();
  private pktListeners = new Set<(p: Packet) => void>();
  private stateListeners = new Set<(s: ConnState) => void>();
  private audioListeners = new Set<(peerId: string, stream: MediaStream) => void>();
  private state: ConnState = "disconnected";
  private disposed = false;

  constructor(private readonly cfg: WebRtcTransportConfig) {}
  private setState(s: ConnState) { this.state = s; this.stateListeners.forEach((f) => f(s)); }
  private roomName(ch: Channel) { return `${this.cfg.roomPrefix ?? "intercom-josjis"}:${ch}`; }

  attachLocalStream(stream: MediaStream | null) {
    this.localStream = stream;
    this.peers.forEach((pc) => {
      pc.getSenders().forEach((s) => s.track?.kind === "audio" && pc.removeTrack(s));
      stream?.getAudioTracks().forEach((t) => pc.addTrack(t, stream));
    });
  }
  setMicEnabled(enabled: boolean) { this.localStream?.getAudioTracks().forEach((t) => { t.enabled = enabled; }); }
  onRemoteAudio(fn: (peerId: string, stream: MediaStream) => void) { this.audioListeners.add(fn); return () => { this.audioListeners.delete(fn); }; }

  joinChannel(ch: Channel, sender: string) {
    if (this.disposed) return;
    const next = this.roomName(ch);
    if (this.room && this.room !== next) { this.closePeers(); this.send({ type: "leave", room: this.room, peerId: this.peerId }); }
    this.room = next; this.channel = ch;
    if (Platform.OS !== "web" || !this.cfg.signalingUrl) return this.setState("disconnected");
    this.ensureSocket(sender);
  }
  leaveChannel(ch: Channel) {
    const r = this.roomName(ch);
    if (this.room === r) { this.closePeers(); this.send({ type: "leave", room: r, peerId: this.peerId }); this.room = null; this.channel = null; this.setState("disconnected"); }
  }
  sendPresence(ch: Channel, sender: string, status: "LIVE" | "MUTE", time: string) { this.setMicEnabled(status === "LIVE"); this.send({ type: "packet", room: this.roomName(ch), peerId: this.peerId, packet: { type: "presence", sender, channel: ch, status, time } }); }
  sendText(ch: Channel, sender: string, text: string, time: string) { this.send({ type: "packet", room: this.roomName(ch), peerId: this.peerId, packet: { type: "msg", sender, channel: ch, text, time } }); }
  sendVoiceLevel(ch: Channel, sender: string, level: number) { this.send({ type: "packet", room: this.roomName(ch), peerId: this.peerId, packet: { type: "voice", sender, channel: ch, level } }); }

  private ensureSocket(sender: string) {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      if (this.ws.readyState === WebSocket.OPEN && this.room) this.send({ type: "join", room: this.room, peerId: this.peerId, sender });
      return;
    }
    this.setState(this.ws ? "reconnecting" : "connecting");
    const ws = new WebSocket(this.cfg.signalingUrl); this.ws = ws;
    ws.onopen = () => { if (!this.disposed) { this.setState("connected"); if (this.room) this.send({ type: "join", room: this.room, peerId: this.peerId, sender }); } };
    ws.onmessage = async (ev) => { if (!this.disposed) { try { const m = JSON.parse(ev.data) as SignalMsg; if (m?.room === this.room) await this.onSignal(m); } catch {} } };
    ws.onclose = () => { if (!this.disposed) { this.closePeers(); this.setState(this.room ? "reconnecting" : "disconnected"); } };
    ws.onerror = () => { if (!this.disposed) this.setState("reconnecting"); };
  }

  private async onSignal(m: SignalMsg) {
    if (m.type === "packet") { if (m.peerId !== this.peerId && m.packet.channel === this.channel) this.pktListeners.forEach((f) => f(m.packet)); return; }
    if (m.type === "leave") { this.peers.get(m.peerId)?.close(); this.peers.delete(m.peerId); return; }
    if (m.type === "join" && m.peerId !== this.peerId) {
      const pc = this.peer(m.peerId); const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
      this.send({ type: "offer", room: m.room, from: this.peerId, to: m.peerId, sdp: offer }); return;
    }
    if (m.type === "offer" && m.to === this.peerId) {
      const pc = this.peer(m.from); await pc.setRemoteDescription(new RTCSessionDescription(m.sdp));
      const answer = await pc.createAnswer(); await pc.setLocalDescription(answer);
      this.send({ type: "answer", room: m.room, from: this.peerId, to: m.from, sdp: answer }); return;
    }
    if (m.type === "answer" && m.to === this.peerId) await this.peers.get(m.from)?.setRemoteDescription(new RTCSessionDescription(m.sdp));
    if (m.type === "ice" && m.to === this.peerId && m.candidate) await this.peers.get(m.from)?.addIceCandidate(new RTCIceCandidate(m.candidate));
  }

  private peer(id: string) {
    const cur = this.peers.get(id); if (cur) return cur;
    const pc = new RTCPeerConnection({ iceServers: this.cfg.iceServers ?? [{ urls: "stun:stun.l.google.com:19302" }] });
    this.localStream?.getAudioTracks().forEach((t) => pc.addTrack(t, this.localStream!));
    pc.onicecandidate = (ev) => ev.candidate && this.room && this.send({ type: "ice", room: this.room, from: this.peerId, to: id, candidate: ev.candidate.toJSON() });
    pc.ontrack = (ev) => ev.streams[0] && this.audioListeners.forEach((f) => f(id, ev.streams[0]));
    this.peers.set(id, pc); return pc;
  }

  private closePeers() { this.peers.forEach((pc) => pc.close()); this.peers.clear(); }
  private send(m: SignalMsg) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }
  onPacket(fn: (p: Packet) => void) { this.pktListeners.add(fn); return () => { this.pktListeners.delete(fn); }; }
  onConnState(fn: (s: ConnState) => void) { this.stateListeners.add(fn); fn(this.state); return () => { this.stateListeners.delete(fn); }; }
  dispose() {
    this.disposed = true;
    if (this.room) this.send({ type: "leave", room: this.room, peerId: this.peerId });
    this.closePeers(); this.ws?.close(); this.ws = null;
    this.pktListeners.clear(); this.stateListeners.clear(); this.audioListeners.clear(); this.setState("disconnected");
  }
}
