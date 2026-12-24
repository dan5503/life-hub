// Takes Apple Watch workouts and daily health numbers from the owner's phone. It only receives; it never hands health data out.
import { createClient } from "npm:@supabase/supabase-js@2";
import { blank, EXTRAS, findWorkouts, howMany, JOBS, named, plan, readDays, readWorkouts } from "./read.js";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
// The iPhone shortcut shows message to its owner, so errors carry one too.
const reply = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body.error ? { ...body, message: body.error } : body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const rpc = async (name: string, args = {}) => {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error(name + ": " + error.message);
  return data;
};
const MAX_BYTES = 8_000_000;

const receive = async (req: Request, key: string) => {
  const owner = await rpc("health_user", { key });
  if (!owner) return reply({ error: "That key isn't right. Make a new one in Life Hub settings." }, 401);
  if (+(req.headers.get("content-length") ?? 0) > MAX_BYTES) return reply({ error: "Too much at once. Turn off route data and workout metrics, or send fewer days." }, 413);
  const text = await req.text();
  if (text.length > MAX_BYTES) return reply({ error: "Too much at once. Turn off route data and workout metrics, or send fewer days." }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return reply({ error: "Set the export format to JSON." }, 400); }
  if (!body?.data && !body?.samples) return reply({ error: "Nothing to read. Set the export format to JSON." }, 400);
  body = named(body);

  const workouts = [...readWorkouts(body), ...findWorkouts(body.samples)], { days, ignored } = readDays(body);
  const dates = [...new Set([...workouts, ...days].map((x) => x.date))];
  const have = await rpc("health_have", { owner, ids: workouts.map((w) => w.id), days: dates });
  const p = plan(workouts, days, have);
  await rpc("health_save", { owner, ...p });
  if (ignored.length) console.log("not used:", ignored.join(", ")); // names only, never values
  if (EXTRAS.includes(body.kind) || JOBS.includes(body.kind)) await rpc("health_got", { owner, which: body.kind });
  // The shortcut says more: "all" since version 5, and shows its own note once everything is in.
  const all = body.more === "all";
  // Run again soon after, such as to pass on a ticked reminder, it skips the slow part. Weight is one quick reading.
  const since = all ? await rpc("health_since", { owner, which: "beats" }) : null, soon = since !== null && since < 1;
  const next = body.more ? await rpc("health_next", { owner, kinds: soon ? ["weight"] : all ? JOBS : EXTRAS }) : undefined;
  const todo = { next, ...(all ? howMany(since) : {}) };
  // How many lines came in each group, never what they say, to tell a phone that sent nothing from one we can't read.
  const count = (x: unknown) => x ? String(x).split("\n").length : 0;
  if (body.samples) console.log("lines:", Object.entries(body.samples).map(([k, g]: [string, any]) => `${k} ${count(g?.start)}/${count(g?.value)}`).join(", ").slice(0, 400));
  if (blank(body)) return reply({ ok: true, ...todo, message: "No health numbers came through" });
  return reply({ ok: true, ...todo, workouts: p.added.length, matched: p.joined.length, days: p.days.length, message: soon ? "Steps are in. The rest was read less than an hour ago." : all ? "Steps are in. Reading the rest takes a few minutes. Keep the screen on." : "Life Hub is up to date" });
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return reply({ error: "Not found" }, 404);
  try {
    const key = req.headers.get("x-key");
    if (key) return await receive(req, key.trim());

    const { data } = await db.auth.getUser((req.headers.get("authorization") ?? "").replace(/^Bearer /i, ""));
    if (!data.user) return reply({ error: "Sign in first" }, 401);
    const owner = data.user.id, b = await req.json().catch(() => ({}));
    if (b.action === "status") return reply(await rpc("health_status", { owner }));
    if (b.action === "off") { await rpc("health_off", { owner }); return reply({ ok: true }); }
    if (b.action === "key") {
      const fresh = [...crypto.getRandomValues(new Uint8Array(20))].map((n) => n.toString(16).padStart(2, "0")).join("");
      await rpc("health_set_key", { owner, key: fresh });
      return reply({ key: fresh, header: "x-key", url: Deno.env.get("SUPABASE_URL") + "/functions/v1/health" });
    }
    return reply({ error: "Not found" }, 404);
  } catch (e) {
    console.error((e as Error).message);
    return reply({ error: "Something went wrong. Try again." }, 500);
  }
});
