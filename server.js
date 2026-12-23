const http = require("http");
const express = require("express");
const cors = require("cors");
const path = require("path");
const { Server, Room } = require("@colyseus/core");
const { WebSocketTransport } = require("@colyseus/ws-transport");

const PORT = process.env.PORT || 2567;
const ROUND_SECONDS = 150; // 2:30

// In-memory lead store (replace with a DB/Supabase/Sheets webhook for production)
const leads = [];

class ArenaRoom extends Room {
  onCreate() {
    this.maxClients = 8;
    this.setState({
      timeLeft: ROUND_SECONDS,
      players: {},
      nodes: [
        { id: "n1", label: "DNS Relay", x: -12, z: -12, hp: 100 },
        { id: "n2", label: "Auth Gate", x: 12, z: -12, hp: 100 },
        { id: "n3", label: "Vault Core", x: 0, z: 12, hp: 100 },
      ],
    });

    this.onMessage("move", (client, data) => {
      const p = this.state.players[client.sessionId];
      if (!p) return;
      p.x = Math.max(-28, Math.min(28, data.x));
      p.z = Math.max(-28, Math.min(28, data.z));
      p.rot = data.rot;
    });

    this.onMessage("shoot", (client, data) => {
      this.broadcast("shot", {
        from: client.sessionId,
        x: data.x,
        z: data.z,
        dx: data.dx,
        dz: data.dz,
      });
    });

    this.onMessage("ability", (client) => {
      const p = this.state.players[client.sessionId];
      if (!p) return;
      this.broadcast("pulse", { id: client.sessionId, x: p.x, z: p.z });
    });

    this.onMessage("hitNode", (client, { nodeId }) => {
      const node = this.state.nodes.find((n) => n.id === nodeId);
      const p = this.state.players[client.sessionId];
      if (!node || !p) return;
      node.hp -= 20;
      p.score += 10;
      if (node.hp <= 0) {
        p.score += 50;
        node.hp = 100;
        node.x = (Math.random() - 0.5) * 32;
        node.z = (Math.random() - 0.5) * 32;
        this.broadcast("toast", `${p.name} secured ${node.label}! (+50)`);
      }
      this.broadcast("state", this.state);
    });

    this.clock.setInterval(() => {
      if (this.state.timeLeft > 0) {
        this.state.timeLeft--;
      } else {
        this.broadcast("roundEnd", this.state.players);
        this.state.timeLeft = ROUND_SECONDS;
        Object.values(this.state.players).forEach((p) => (p.score = 0));
      }
      this.broadcast("state", this.state);
    }, 1000);
  }

  onJoin(client, options) {
    this.state.players[client.sessionId] = {
      id: client.sessionId,
      name: (options?.name || "Sentinel").slice(0, 16),
      x: (Math.random() - 0.5) * 10,
      z: (Math.random() - 0.5) * 10,
      rot: 0,
      score: 0,
      color: Math.floor(Math.random() * 0xffffff),
    };
    this.broadcast("state", this.state);
  }

  onLeave(client) {
    delete this.state.players[client.sessionId];
    this.broadcast("state", this.state);
  }
}

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.post("/api/lead", (req, res) => {
  const { name, email } = req.body || {};
  if (!name || !email || !email.includes("@")) {
    return res.status(400).json({ error: "Valid name and email required." });
  }
  leads.push({ name, email, ts: new Date().toISOString() });
  console.log("New player lead:", { name, email });
  res.json({ ok: true });
});

app.get("/api/leads", (_req, res) => res.json({ count: leads.length, leads }));

const server = http.createServer(app);
const gameServer = new Server({
  transport: new WebSocketTransport({ server }),
});

gameServer.define("arena", ArenaRoom);

server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
