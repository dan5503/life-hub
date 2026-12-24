// Which mail services we can read, and turning a message into a few plain lines.
export const SERVICES = {
  gmail: { host: "imap.gmail.com", domains: /^(gmail|googlemail)\.com$/ },
  icloud: { host: "imap.mail.me.com", domains: /^(icloud|me|mac)\.com$/ },
  yahoo: { host: "imap.mail.yahoo.com", domains: /^(yahoo\.[a-z.]+|ymail\.com|rocketmail\.com)$/ },
};

/** "gmail", "icloud" or "yahoo" for a personal address, or null. Work addresses are never matched. */
export const serviceFor = (email) => {
  const m = /^[^\s@]+@([^\s@]+)$/.exec(String(email).trim().toLowerCase());
  return m ? Object.keys(SERVICES).find((k) => SERVICES[k].domains.test(m[1])) ?? null : null;
};

/** App passwords are shown in groups with spaces, or dashes for Apple. Google and Yahoo want the spaces gone. */
export const cleanPassword = (raw) => String(raw).replace(/\s+/g, "");

/** Apple's app passwords are four groups of letters joined by dashes. Google's and Yahoo's have no dashes. */
export const mismatch = (service, pass) => {
  const apple = /^[a-z]{4}(-[a-z]{4}){3}$/i.test(pass);
  if (apple && service !== "icloud") return "That looks like an Apple app password. It only works with your address ending in @icloud.com, @me.com or @mac.com.";
  if (!apple && service === "icloud" && /^[a-z]{16}$/i.test(pass)) return "Apple app passwords have dashes, like abcd-efgh-ijkl-mnop. Paste it exactly as Apple shows it.";
  return null;
};

const ENTITIES = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', ndash: "-", mdash: "-", hellip: "..." };
export const htmlText = (html) => String(html)
  .replace(/<!--[\s\S]*?(-->|$)/g, " ")
  .replace(/<(style|script|head|title)\b[\s\S]*?(<\/\1\s*>|$)/gi, " ")
  .replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)\b[^>]*>/gi, "\n")
  .replace(/<[^>]*(>|$)/g, " ")
  .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (all, e) => {
    if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? " ";
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1);
    return n > 31 && n < 0x110000 ? String.fromCodePoint(n) : " ";
  });

export const tidy = (text, max = 3000) => String(text)
  .replace(/[\u0000\u200b-\u200f\u034f\u00ad\ufeff]/g, "").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{2,}/g, "\n").trim().slice(0, max);

// Forwarding services note the address a message first came to in one of these. The To line often has a list's name instead.
const VIA = ["x-forwarded-for", "x-original-to", "x-forwarded-to", "resent-from", "resent-to", "delivered-to"];
/** The personal addresses a message passed through, other than the mailbox it was read from. */
export const forwardedFrom = (headers, own) => [...new Set((headers ?? []).filter((h) => VIA.includes(h.key))
  .flatMap((h) => String(h.value).toLowerCase().match(/[^\s<>,;"]+@[^\s<>,;"]+/g) ?? []))].filter((a) => a !== own);

/** One row for the database from a parsed message. */
export const toRow = (uid, mail, received, own = "") => {
  const who = (a) => a ? [a.name, a.address && `<${a.address}>`].filter(Boolean).join(" ") : "";
  const has = (k) => (mail.headers ?? []).some((h) => h.key === k);
  const plain = tidy(mail.text ?? ""), date = new Date(received ?? mail.date ?? NaN);
  return {
    uid, message_id: mail.messageId ?? null, sent_at: isNaN(+date) ? null : date.toISOString(),
    sender: tidy(who(mail.from), 300), recipient: tidy([...forwardedFrom(mail.headers, own).map((a) => "via " + a), ...(mail.to ?? []).map(who)].join(", "), 300), subject: tidy(mail.subject ?? "", 300),
    bulk: has("list-unsubscribe") || has("list-id"),
    body: plain.length > 40 ? plain : tidy(htmlText(mail.html ?? "")) || plain,
  };
};
