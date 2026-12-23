// Takes reminders and chosen notes from the owner's iPhone. It uses the same key as the health function, and only receives.
import { createClient } from "npm:@supabase/supabase-js@2";
import { planNotes, planReminders, readNotes, readReminders } from "./read.js";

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
const MAX_BYTES = 4_000_000;
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Shortcuts shows whatever comes back, so answers to the phone are one plain sentence in `message`.
const receive = async (req: Request, key: string) => {
  const owner = await rpc("health_user", { key });
  if (!owner) return reply({ message: "Life Hub didn't accept the key. Make a new one in Settings, then paste it into this shortcut." }, 401);
  const body = await req.text();
  if (body.length > MAX_BYTES) return reply({ message: "That was too much at once. Move some notes out of the Life Hub folder and try again." }, 413);
  let b;
  try { b = JSON.parse(body); } catch { return reply({ message: "Life Hub couldn't read that." }, 400); }
  if (typeof b?.reminders !== "string" && typeof b?.notes !== "string") return reply({ message: "Nothing arrived from Reminders or Notes." }, 400);

  const { seen, today } = await rpc("phone_seen", { owner }), said = [];
  if (typeof b.reminders === "string") {
    const rows = readReminders(b.reminders);
    await rpc("phone_save", { owner, which: "items", ...planReminders(rows, seen.items ?? {}, today) });
    said.push(count(rows.filter((r) => !r.done).length, "reminder"));
  }
  if (typeof b.notes === "string") {
    const rows = readNotes(b.notes);
    await rpc("phone_save", { owner, which: "notes", ...planNotes(rows, seen.notes ?? {}) });
    said.push(count(rows.length, "note"));
  }
  return reply({ message: `Life Hub is up to date: ${said.join(" and ")}.` });
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return reply({ error: "Not found" }, 404);
  try {
    const key = req.headers.get("x-key");
    if (key) return await receive(req, key.trim());

    const { data } = await db.auth.getUser((req.headers.get("authorization") ?? "").replace(/^Bearer /i, ""));
    if (!data.user) return reply({ error: "Sign in first" }, 401);
    const b = await req.json().catch(() => ({}));
    if (b.action === "status") return reply(await rpc("phone_status", { owner: data.user.id }));
    return reply({ error: "Not found" }, 404);
  } catch (e) {
    console.error((e as Error).message);
    return reply({ error: "Something went wrong. Try again.", message: "Something went wrong at Life Hub. It will try again next time." }, 500);
  }
});
