// One shared MatTrack board. The app sends small ops (put/del athlete, folders, event); one Durable Object
// applies them in order, so two phones editing at once never overwrite each other.
// FREE-TIER GUARD: Workers Free plan stops at 100k requests a day (no bill). Writes are also capped at
// WRITE_CAP a day here, far under the 100k rows/day free SQLite limit.
import { DurableObject } from "cloudflare:workers";

const ORIGINS = ["https://shadedblonde.github.io", "http://localhost:8765"];
const WRITE_CAP = 5000, MAX_ATHLETES = 3000, MAX_OPS = 500;

const str = (v, n) => String(v ?? "").slice(0, n);
const cleanAthlete = a => a && a.id ? { id: str(a.id, 20), name: str(a.name, 120), folderId: str(a.folderId, 40), tag: str(a.tag, 16), pkg: str(a.pkg, 40) } : null;
const cleanFolders = fs => Array.isArray(fs) && fs.length ? fs.slice(0, 30).map(f => ({ id: str(f.id, 40), name: str(f.name, 40), color: /^#[0-9a-f]{6}$/i.test(f.color) ? f.color : "#666666" })) : null;

export class Board extends DurableObject {
  async fetch(req) {
    // Read the body before the saved list: awaiting it in between lets a second request work from a stale copy.
    const body = req.method === "POST" ? await req.json().catch(() => null) : null;
    const doc = (await this.ctx.storage.get("doc")) || { rev: 0, eventId: null, eventName: "", folders: null, athletes: [] };
    if (req.method !== "POST") return Response.json(doc);
    const ops = body?.ops || [];
    if (ops.length > MAX_OPS) return Response.json({ error: `Too many changes at once (max ${MAX_OPS}).` }, { status: 413 });
    if (!ops.length) return Response.json(doc);
    const day = new Date().toISOString().slice(0, 10);
    const use = (await this.ctx.storage.get("use")) || { day, writes: 0 };
    if (use.day !== day) Object.assign(use, { day, writes: 0 });
    if (use.writes >= WRITE_CAP) return Response.json({ ...doc, error: "Daily sync limit reached (keeps Cloudflare free). Resets at midnight UTC." }, { status: 429 });
    for (const o of ops) {
      if (o.t === "put") {
        const a = cleanAthlete(o.a); if (!a) continue;
        const i = doc.athletes.findIndex(x => x.id === a.id);
        if (i >= 0) doc.athletes[i] = a; else if (doc.athletes.length < MAX_ATHLETES) doc.athletes.push(a);
      } else if (o.t === "del") doc.athletes = doc.athletes.filter(x => x.id !== String(o.id));
      else if (o.t === "folders") { const f = cleanFolders(o.folders); if (f) doc.folders = f; }
      else if (o.t === "event") { doc.eventId = o.eventId ? str(o.eventId, 20) : null; doc.eventName = str(o.eventName, 160); }
    }
    doc.rev++; use.writes++;
    await this.ctx.storage.put({ doc, use });
    return Response.json(doc);
  }
}

async function keyOk(got, want) {
  if (!want || !got) return false;
  const [a, b] = await Promise.all([got, want].map(s => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
  return crypto.subtle.timingSafeEqual(a, b);
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin");
    const cors = { "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0],
      "Access-Control-Allow-Headers": "Content-Type, X-Key", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Vary": "Origin" };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    let res;
    const url = new URL(req.url);
    const board = () => env.BOARD.get(env.BOARD.idFromName(url.searchParams.get("b") === "test" ? "test" : "main")); // ?b=test: dev board, used on localhost
    if (url.pathname === "/view" && req.method === "GET") { // public, no code: event, folders and names (never tags or packages)
      const d = await (await board().fetch(req)).json();
      res = Response.json({ eventId: d.eventId, eventName: d.eventName, folders: d.folders, athletes: d.athletes.map(({ id, name, folderId }) => ({ id, name, folderId })) });
    } else if (url.pathname !== "/board") res = new Response("Not found", { status: 404 });
    else if (!(await keyOk(req.headers.get("X-Key"), env.SYNC_KEY))) res = Response.json({ error: "Wrong sync code." }, { status: 401 });
    else res = await board().fetch(req);
    res = new Response(res.body, { status: res.status, headers: res.headers });
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  },
};
