// Reads the owner's personal mailboxes. It only ever looks: mailboxes are opened read only, and nothing is sent, moved or marked.
import { createClient } from "npm:@supabase/supabase-js@2";
import { ImapFlow } from "npm:imapflow@2.15.2";
import PostalMime from "npm:postal-mime@4.3.0";
import { cleanPassword, mismatch, serviceFor, SERVICES, toRow } from "./message.js";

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

const BATCH = 40, LOOK_BACK = 60, HEAD_BYTES = 40000;
type Service = keyof typeof SERVICES;

const login = async (user: string, pass: string, service: Service) => {
  const client = new ImapFlow({
    host: SERVICES[service].host, port: 993, secure: true, auth: { user, pass },
    logger: false, disableAutoIdle: true, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 40000,
  });
  client.on("error", () => {}); // the awaited call reports it
  await client.connect();
  return client;
};
// Apple usually wants only the part before the @, and sometimes the whole address.
const open = async (email: string, pass: string, service: Service) => {
  if (service !== "icloud") return await login(email, pass, service);
  try {
    return await login(email.split("@")[0], pass, service);
  } catch (e) {
    if (reason(e) !== "password") throw e;
    return await login(email, pass, service);
  }
};
// What went wrong, in words safe to show and store. Never includes the server's own text.
const reason = (e: unknown) => (e as { authenticationFailed?: boolean }).authenticationFailed ? "password" : "connection";

const sync = async () => {
  const a = await rpc("mail_take");
  if (!a) return { idle: true };
  let client: ImapFlow | undefined;
  try {
    client = await open(a.email, a.pass, a.provider);
    // The spam folder is read too, because forwarded mail often lands there. Its rows are marked "spam:".
    const junk = (await client.list()).find((f: { specialUse?: string; path: string }) => f.specialUse === "\\Junk" || /^(junk|spam|bulk)( mail)?$/i.test(f.path))?.path;
    const days = a.ok_at && !a.backlog ? Math.min(LOOK_BACK, Math.ceil((Date.now() - Date.parse(a.ok_at)) / 864e5) + 2) : LOOK_BACK;
    let room = BATCH, left = 0, saved = 0;
    const seen: unknown[][] = []; // per folder: messages in it, recent ones, fetched ones, day of the newest
    for (const [folder, mark] of [["INBOX", ""], ...(junk ? [[junk, "spam:"]] : [])]) {
      const box = await client.mailboxOpen(folder, { readOnly: true });
      const validity = mark + box.uidValidity;
      // Dates are read from the messages themselves, because search answers differ between services.
      const since = Date.now() - days * 864e5, found: number[] = [];
      let newest = 0;
      if (box.exists) {
        for await (const m of client.fetch(`${Math.max(1, box.exists - (days < LOOK_BACK ? 500 : 5000) + 1)}:*`, { uid: true, internalDate: true })) {
          const at = +new Date(m.internalDate ?? 0);
          newest = Math.max(newest, at);
          if (at >= since) found.push(m.uid);
        }
      }
      const known = new Set<number>(await rpc("mail_known", { account: a.id, validity }));
      const fresh = found.filter((u: number) => !known.has(u)).sort((x: number, y: number) => y - x); // newest first
      const batch = fresh.slice(0, room), rows = [];
      if (batch.length) {
        for await (const m of client.fetch(batch, { uid: true, internalDate: true, source: { start: 0, maxLength: HEAD_BYTES } }, { uid: true })) {
          rows.push(toRow(m.uid, await PostalMime.parse(m.source ?? ""), m.internalDate, a.email));
        }
      }
      room -= batch.length; left += fresh.length - batch.length; saved += rows.length;
      seen.push([box.exists, found.length, rows.length, newest && new Date(newest).toISOString().slice(0, 10)]);
      await rpc("mail_save", { account: a.id, validity, rows, left_over: left });
    }
    return { saved, left, seen };
  } catch (e) {
    const why = reason(e);
    console.warn("mail sync failed:", a.provider, why, (e as { code?: string }).code ?? (e as Error).name);
    await rpc("mail_fail", { account: a.id, why });
    return { failed: why };
  } finally {
    client?.close();
  }
};

// Can each service be reached from here? A made-up login should come back as "password", never "connection".
const check = async () => Object.fromEntries(await Promise.all((Object.keys(SERVICES) as Service[]).map(async (k) => {
  try {
    (await open("life.hub.check.nobody@" + { gmail: "gmail.com", icloud: "icloud.com", yahoo: "yahoo.com" }[k], "notarealpassword", k)).close();
    return [k, "open"];
  } catch (e) {
    return [k, reason(e) + " " + ((e as { code?: string }).code ?? (e as Error).message)];
  }
})));

const add = async (user: string, b: Record<string, string>) => {
  const email = String(b.email ?? "").trim().toLowerCase(), pass = cleanPassword(b.password ?? ""), service = serviceFor(email) as Service | null;
  if (!service) return reply({ error: "This works with Gmail, iCloud and Yahoo addresses. Outlook has to be forwarded to one of those." }, 400);
  if (pass.length < 12 || pass.length > 64) return reply({ error: "That doesn't look like an app password. Don't use your normal password here." }, 400);
  const wrong = mismatch(service, pass);
  if (wrong) return reply({ error: wrong }, 400);
  let client: ImapFlow | undefined;
  try {
    client = await open(email, pass, service);
    await client.mailboxOpen("INBOX", { readOnly: true });
  } catch (e) {
    const why = reason(e);
    console.warn("mail add failed:", service, why, (e as { code?: string }).code ?? (e as Error).name);
    return reply({ error: why === "password" ? "The mail service didn't accept that app password. Make a new one and paste it again." : "Couldn't reach the mail service. Try again in a minute." }, 400);
  } finally {
    client?.close();
  }
  await rpc("mail_add", { owner: user, addr: email, kind: service, pass });
  return reply({ ok: true, accounts: await rpc("mail_list", { owner: user }) });
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return reply({ error: "Not found" }, 404);
  try {
    const b = await req.json().catch(() => ({}));
    if (b.action === "sync" || b.action === "check") {
      const c = await rpc("hub_config");
      if (!c.cron_secret || req.headers.get("x-hub-secret") !== c.cron_secret) return reply({ error: "Not allowed" }, 403);
      return reply(b.action === "sync" ? await sync() : await check());
    }
    const { data } = await db.auth.getUser((req.headers.get("authorization") ?? "").replace(/^Bearer /i, ""));
    if (!data.user) return reply({ error: "Sign in first" }, 401);
    if (b.action === "list") return reply({ accounts: await rpc("mail_list", { owner: data.user.id }) });
    if (b.action === "add") return await add(data.user.id, b);
    if (b.action === "remove") {
      await rpc("mail_drop", { owner: data.user.id, account: b.id });
      return reply({ ok: true, accounts: await rpc("mail_list", { owner: data.user.id }) });
    }
    return reply({ error: "Not found" }, 404);
  } catch (e) {
    console.error((e as Error).message);
    return reply({ error: "Something went wrong. Try again." }, 500);
  }
});
