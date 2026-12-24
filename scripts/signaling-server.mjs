import { WebSocketServer } from "ws";

const port = Number(process.env.PORT || 8787);
const wss = new WebSocketServer({ port });
const rooms = new Map();

function leaveAll(ws) {
  for (const [room, peers] of rooms.entries()) {
    for (const [peerId, sock] of peers.entries()) {
      if (sock === ws) {
        peers.delete(peerId);
        for (const other of peers.values()) {
          if (other.readyState === 1) {
            other.send(JSON.stringify({ type: "leave", room, peerId }));
          }
        }
      }
    }
    if (peers.size === 0) rooms.delete(room);
  }
}

wss.on("connection", (ws) => {
  ws.on("message", (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg?.room) return;
    const peers = rooms.get(msg.room) ?? new Map();
    rooms.set(msg.room, peers);
    if (msg.type === "join" && msg.peerId) peers.set(msg.peerId, ws);
    if (msg.to) {
      const target = peers.get(msg.to);
      if (target?.readyState === 1) target.send(JSON.stringify(msg));
      return;
    }
    for (const sock of peers.values()) {
      if (sock !== ws && sock.readyState === 1) sock.send(JSON.stringify(msg));
    }
  });
  ws.on("close", () => leaveAll(ws));
});

console.log(`Signaling WS listening on ws://0.0.0.0:${port}`);
