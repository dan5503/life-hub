// Takes reminders, chosen notes and chosen calendars from the owner's iPhone. It uses the same key as the health
// function. The one thing it gives back is which reminders were ticked in the app, so the phone can mark them complete.
import { createClient } from "npm:@supabase/supabase-js@2";
import { allowed, pickCalendars, planFinish, planNotes, planReminders, readEvents, readNotes, readReminders } from "./read.js";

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

// The shortcut shows whatever comes back, so the phone is answered with one plain sentence.
const say = (words: string, status = 200) => new Response(words, { status, headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8" } });

const setting = async (owner: string, id: string) => {
  const { data, error } = await db.from("docs").select("data").eq("user_id", owner).eq("coll", "settings").eq("id", id).maybeSingle();
  if (error) throw new Error("settings: " + error.message);
  return data?.data ?? {};
};
const save = async (owner: string, data: unknown) => {
  const { error } = await db.from("docs").upsert({ user_id: owner, coll: "settings", id: "phoneCalendar", data }, { onConflict: "user_id,coll,id" });
  if (error) throw new Error("settings: " + error.message);
};

const receive = async (req: Request, key: string) => {
  const owner = await rpc("health_user", { key });
  if (!owner) return say("Life Hub didn't accept this address. Copy a new one from Settings and paste it into the shortcut.", 401);
  const body = await req.text();
  if (body.length > MAX_BYTES) return say("That was too much at once. Send fewer notes.", 413);
  let b, text;
  try { b = JSON.parse(body); text = b?.text; } catch { /* handled below */ }

  // Calendars take two steps, so events from the ones left out never leave the phone: names first, then events from the chosen ones.
  if (typeof b?.calendars === "string") {
    const choice = (await setting(owner, "calendarChoice")).on, calendars = pickCalendars(b.calendars, choice);
    const old = await setting(owner, "phoneCalendar"), known = new Set(calendars.map((c) => c.name));
    const kept = (old.calendars ?? []).filter((c: { name: string }) => !known.has(c.name)); // one with nothing coming up is still a calendar
    await save(owner, { ...old, calendars: pickCalendars([...calendars, ...kept].map((c) => c.name).join("\n"), choice) });
    return say(allowed(calendars) || "|none|");
  }
  if (typeof b?.events === "string") {
    const { today } = await rpc("phone_seen", { owner }), now = await setting(owner, "phoneCalendar"), calendars = now.calendars ?? [];
    const events = readEvents(b.events, today, calendars);
    await save(owner, { calendars, events, at: Date.now() }); // everything each time, so moved and deleted events sort themselves out
    const off = calendars.filter((c: { on: boolean }) => !c.on).length;
    return say(`Calendars: ${count(events.length, "event")}.` + (off ? ` ${count(off, "calendar")} left out. Choose which to show in Settings.` : ""));
  }
  if (typeof b?.added === "string") return reply({ message: "Thanks" });
  if (typeof text !== "string") return say("Life Hub got nothing. Check that Request Body is JSON, with one Text field named text.", 400);

  // Since version 5 the shortcut asks for both: words to show, and reminders to finish. It can also make the reminders in add
  // ([{id, title, when}]) and then send {added}; nothing is asked for yet.
  const both = b.back === "yes";
  const answer = (message: string, finish = "", status = 200) => both ? reply({ message, finish, add: [] }, status) : say(message, status);

  const reminders = readReminders(text), notes = readNotes(text);
  if (!reminders.length && !notes.length) {
    return text.trim() ? answer("Life Hub couldn't read that. Check the labels: Reminder, Due and Made, or Note, Made and Text.", "", 400) : answer("Nothing to send.");
  }
  const { seen, today } = await rpc("phone_seen", { owner }), said = [];
  let finish = { ids: [] as string[], words: "" };
  if (reminders.length) {
    await rpc("phone_save", { owner, which: "items", ...planReminders(reminders, seen.items ?? {}, today) });
    if (both) {
      const { data, error } = await db.from("docs").select("id").eq("user_id", owner).eq("coll", "items").eq("data->>done", "true").like("id", "reminder-%");
      if (error) throw new Error("ticked: " + error.message);
      finish = planFinish(text, seen.items ?? {}, (data ?? []).map((d) => d.id));
      await rpc("phone_asked", { owner, ids: finish.ids });
    }
    said.push(count(reminders.length - finish.ids.length, "open reminder"));
  }
  if (notes.length) {
    await rpc("phone_save", { owner, which: "notes", ...planNotes(notes, seen.notes ?? {}) });
    said.push(count(notes.length, "note"));
  }
  return answer(`Life Hub is up to date: ${said.join(" and ")}.` + (finish.ids.length ? ` ${count(finish.ids.length, "reminder")} you checked off in Life Hub ${finish.ids.length === 1 ? "is" : "are"} being completed in Reminders.` : ""), finish.words);
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return reply({ error: "Not found" }, 404);
  try {
    const key = new URL(req.url).searchParams.get("key"); // in the address, so there is one thing to paste
    if (key) return await receive(req, key.trim());

    const { data } = await db.auth.getUser((req.headers.get("authorization") ?? "").replace(/^Bearer /i, ""));
    if (!data.user) return reply({ error: "Sign in first" }, 401);
    const b = await req.json().catch(() => ({}));
    if (b.action === "status") return reply(await rpc("phone_status", { owner: data.user.id }));
    return reply({ error: "Not found" }, 404);
  } catch (e) {
    console.error((e as Error).message);
    return reply({ error: "Something went wrong. Try again." }, 500);
  }
});
