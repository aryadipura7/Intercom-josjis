import { Platform } from "react-native";

export const CHANNELS = ["Kanal 1", "Kanal 2", "Kanal 3"] as const;
export type Channel = (typeof CHANNELS)[number];
export type ConnState = "disconnected" | "connecting" | "connected" | "reconnecting";
export type TransportMode = "local-broadcast" | "webrtc";

export type Packet =
  | { type: "msg"; sender: string; channel: Channel; text: string; time: string }
  | { type: "presence"; sender: string; channel: Channel; status: "LIVE" | "MUTE"; time: string }
  | { type: "voice"; sender: string; channel: Channel; level: number };

export interface IntercomTransport {
  readonly mode: TransportMode;
  joinChannel(channel: Channel, sender: string): void;
  leaveChannel(channel: Channel, sender: string): void;
  sendPresence(channel: Channel, sender: string, status: "LIVE" | "MUTE", time: string): void;
  sendText(channel: Channel, sender: string, text: string, time: string): void;
  sendVoiceLevel(channel: Channel, sender: string, level: number): void;
  onPacket(handler: (pkt: Packet) => void): () => void;
  onConnState(handler: (state: ConnState) => void): () => void;
  dispose(): void;
}

export class BroadcastIntercomTransport implements IntercomTransport {
  readonly mode: TransportMode = "local-broadcast";
  private bc: BroadcastChannel | null = null;
  private packetListeners = new Set<(pkt: Packet) => void>();
  private stateListeners = new Set<(state: ConnState) => void>();
  private state: ConnState = "disconnected";

  constructor(roomName = "intercom-josjis-room") {
    if (Platform.OS !== "web" || typeof BroadcastChannel === "undefined") return;
    this.setState("connecting");
    const bc = new BroadcastChannel(roomName);
    this.bc = bc;
    bc.onmessage = (ev: MessageEvent<Packet>) => {
      if (ev.data) this.packetListeners.forEach((fn) => fn(ev.data));
    };
    this.setState("connected");
  }

  private setState(next: ConnState) {
    this.state = next;
    this.stateListeners.forEach((fn) => fn(next));
  }

  joinChannel(_c: Channel, _s: string): void {
    if (this.bc && this.state !== "connected") this.setState("connected");
  }

  leaveChannel(_c: Channel, _s: string): void {}

  sendPresence(channel: Channel, sender: string, status: "LIVE" | "MUTE", time: string): void {
    this.post({ type: "presence", sender, channel, status, time });
  }

  sendText(channel: Channel, sender: string, text: string, time: string): void {
    this.post({ type: "msg", sender, channel, text, time });
  }

  sendVoiceLevel(channel: Channel, sender: string, level: number): void {
    this.post({ type: "voice", sender, channel, level });
  }

  private post(pkt: Packet): void {
    if (Platform.OS === "web" && this.bc) this.bc.postMessage(pkt);
  }

  onPacket(h: (pkt: Packet) => void): () => void {
    this.packetListeners.add(h);
    return () => {
      this.packetListeners.delete(h);
    };
  }

  onConnState(h: (s: ConnState) => void): () => void {
    this.stateListeners.add(h);
    h(this.state);
    return () => {
      this.stateListeners.delete(h);
    };
  }

  dispose(): void {
    this.bc?.close();
    this.bc = null;
    this.packetListeners.clear();
    this.stateListeners.clear();
    this.setState("disconnected");
  }
}
