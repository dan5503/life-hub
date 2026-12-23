// The hub's one server function: makes the owner's account, and sends alerts.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import ICAL from "npm:ical.js@2.2.1";
import { expand, fetchCalendar } from "./calendar.js";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const rpc = async (name: string, args = {}) => {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error(name + ": " + error.message);
  return data;
};

const config = async () => {
  let c = await rpc("hub_config");
  if (!c.vapid_public) {
    const k = webpush.generateVAPIDKeys();
    await rpc("hub_set_keys", { pub: k.publicKey, priv: k.privateKey });
    c = await rpc("hub_config"); // whichever pair was saved first wins
  }
  return c;
};

type Note = { title: string; body: string; tag: string; go?: string };
// Returns how many devices took it, and whether any failed in a way worth retrying.
const send = async (user: string, note: Note, c: Record<string, string>) => {
  const { data: subs, error } = await db.from("push_subs").select("endpoint,p256dh,auth").eq("user_id", user);
  if (error) throw new Error(error.message);
  let sent = 0, retry = false;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(note), {
        TTL: 7200, urgency: "high", timeout: 10000,
        vapidDetails: { subject: c.site_url, publicKey: c.vapid_public, privateKey: c.vapid_private },
      });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      console.log("push failed", code ?? (e as Error).message);
      if (code === 404 || code === 410) await db.from("push_subs").delete().eq("endpoint", s.endpoint);
      else retry = true;
    }
  }));
  return { sent, retry };
};

const clock = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "AM" : "PM"}`;
};
type Due = { user_id: string; item_id: string; title: string; clock: string | null; day: string; fire_at: string; go: string | null };

// Day-before alerts say so. Wall-clock minus real time is a few hours at most for same-day ones.
const ahead = (d: Due) => Date.parse(`${d.day}T${d.clock ?? "09:00"}:00Z`) - Date.parse(d.fire_at) > 12 * 36e5;
const sendDue = async () => {
  const due: Due[] = await rpc("hub_due");
  if (!due.length) return { due: 0, sent: 0 };
  const c = await config();
  // Things due at the same moment arrive as one alert, not a pile of them.
  const groups = new Map<string, Due[]>();
  for (const d of due) groups.set(d.user_id + d.fire_at, [...(groups.get(d.user_id + d.fire_at) ?? []), d]);
  let sent = 0;
  for (const g of groups.values()) {
    const line = (d: Due) => (d.clock ? clock(d.clock) + "  " : "") + d.title;
    // Appointments never say what kind they are: this text shows on lock screens and watches.
    const note = g.length === 1 && g[0].go === "prep"
      ? { title: "You have an appointment" + (ahead(g[0]) ? " tomorrow" : g[0].clock ? "" : " today") + (g[0].clock ? " at " + clock(g[0].clock) : ""), body: "Tap to get ready.", tag: g[0].item_id, go: "prep" }
      : g.length === 1 && g[0].go
      ? { title: g[0].title, body: "Tap to write it down.", tag: g[0].item_id, go: g[0].go }
      : g.length === 1
      ? { title: g[0].title.slice(0, 200), body: (ahead(g[0]) ? "Tomorrow" + (g[0].clock ? ", " : "") : "") + (g[0].clock ? clock(g[0].clock) : ahead(g[0]) ? "" : "For the day"), tag: g[0].item_id }
      : { title: `${g.length} things coming up`, body: g.slice(0, 6).map(line).join("\n").slice(0, 1000), tag: g[0].fire_at };
    const r = await send(g[0].user_id, note, c);
    sent += r.sent;
    if (r.sent || !r.retry) await rpc("hub_mark", { rows: g });
  }
  return { due: due.length, sent };
};

// A calendar other apps can subscribe to. Names and times only.
const feed = async (token: string) => {
  const { tz, items } = await rpc("hub_feed", { token }) ?? {};
  if (!items) return reply({ error: "Not found" }, 404);
  const text = (s: string) => s.replace(/\\/g, "\\\\").replace(/\r?\n/g, " ").replace(/([,;])/g, "\\$1");
  const fold = (l: string) => { // lines longer than 75 bytes must be wrapped
    const out: string[] = []; let cur = "", n = 0;
    for (const ch of l) { const b = new TextEncoder().encode(ch).length; if (n + b > 73) { out.push(cur); cur = " "; n = 1; } cur += ch; n += b; }
    return [...out, cur].join("\r\n");
  };
  const stamp = (d: Date) => d.toISOString().slice(0, 19).replace(/[-:]/g, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Life Hub//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:Life Hub", "X-WR-TIMEZONE:" + tz, "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H"];
  for (const x of items) {
    const day = /^([01]\d|2[0-3]):[0-5]\d$/.test(x.time ?? "") ? "" : ";VALUE=DATE";
    const start = new Date(`${x.date}T${day ? "00:00" : x.time}:00Z`); // wall-clock time, labelled with tz below
    const end = new Date(+start + (day ? 864e5 : x.kind === "event" ? 36e5 : 18e5));
    const put = (d: Date) => day ? `${day}:${stamp(d).slice(0, 8)}` : `;TZID=${tz}:${stamp(d)}`;
    lines.push("BEGIN:VEVENT", `UID:${encodeURIComponent(x.id)}@life-hub`, `DTSTAMP:${stamp(new Date(x.updated_at))}Z`, "DTSTART" + put(start), "DTEND" + put(end), "SUMMARY:" + text(String(x.title ?? "")));
    if (/^(daily|weekly|monthly|yearly)$/.test(x.repeat ?? "")) lines.push("RRULE:FREQ=" + x.repeat.toUpperCase());
    lines.push("TRANSP:" + (x.kind === "event" && !day ? "OPAQUE" : "TRANSPARENT"), "END:VEVENT");
  }
  return new Response([...lines, "END:VCALENDAR"].map(fold).join("\r\n") + "\r\n", { headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "no-store" } });
};

// Events from the calendars the owner added in Settings. Read fresh each time, never stored.
const calendars = async (user: string, from: string, tz: string) => {
  if (!/^\d{4}-\d\d-\d\d$/.test(from)) throw new Error("bad date");
  const { data } = await db.from("docs").select("data").eq("user_id", user).eq("coll", "settings").eq("id", "calendars").maybeSingle();
  const list: { name: string; url: string }[] = (data?.data?.list ?? []).slice(0, 10), failed: string[] = [];
  const events = (await Promise.all(list.map(async (c) => {
    try {
      return expand(ICAL, await fetchCalendar(c.url), from, 60, tz).map((e) => ({ ...e, from: c.name }));
    } catch (e) {
      console.warn("calendar failed:", (e as Error).message);
      failed.push(c.name);
      return [];
    }
  }))).flat();
  return { events, failed };
};

const claim = async (b: Record<string, string>) => {
  const email = String(b.email ?? "").trim().toLowerCase(), password = String(b.password ?? ""), code = String(b.code ?? "").trim();
  if (!(await rpc("hub_code", { code, burn: false }))) return reply({ error: "That setup code isn't right, or it has expired." }, 403);
  if (!/^\S+@\S+\.\S+$/.test(email)) return reply({ error: "Check the email address." }, 400);
  if (password.length < 10) return reply({ error: "Use at least 10 characters for the password." }, 400);
  const owner = await rpc("hub_owner");
  if (owner && owner.email !== email) return reply({ error: "This hub already belongs to a different email." }, 403);
  const { error } = owner // a new code given to the owner is how a forgotten password is replaced
    ? await db.auth.admin.updateUserById(owner.id, { password })
    : await db.auth.admin.createUser({
      email, password, email_confirm: true, // the database checks setup_code again before it lets the account in
      user_metadata: { name: String(b.name ?? "").trim().slice(0, 40), setup_code: code },
    });
  if (error) return reply({ error: error.message }, 400);
  await rpc("hub_code", { code, burn: true });
  if (b.tz) await rpc("hub_set_tz", { zone: String(b.tz) }).catch(() => {}); // the old zone stays if this one isn't real
  return reply({ ok: true });
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const wanted = new URL(req.url).searchParams.get("feed");
  if (req.method === "GET" && wanted) return await feed(wanted).catch((e) => (console.error(e), reply({ error: "Something went wrong." }, 500)));
  if (req.method !== "POST") return reply({ error: "Not found" }, 404);
  try {
    const b = await req.json().catch(() => ({}));
    if (b.action === "claim") return await claim(b);
    if (b.action === "send") {
      const c = await rpc("hub_config");
      if (req.headers.get("x-hub-secret") !== c.cron_secret) return reply({ error: "Not allowed" }, 403);
      return reply(await sendDue());
    }
    // Everything below needs the owner to be signed in.
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer /i, "");
    const { data } = await db.auth.getUser(token);
    if (!data.user) return reply({ error: "Sign in first" }, 401);
    if (b.action === "calendar") return reply(await calendars(data.user.id, String(b.from), String(b.tz)));
    const c = await config();
    if (b.action === "feed") return reply({ token: c.feed_token });
    if (b.action === "key") return reply({ key: c.vapid_public });
    if (b.action === "test") {
      return reply(await send(data.user.id, { title: "Alerts are on", body: "This is what a reminder will look like.", tag: "test" }, c));
    }
    return reply({ error: "Not found" }, 404);
  } catch (e) {
    console.error(e);
    return reply({ error: "Something went wrong. Try again." }, 500);
  }
});
