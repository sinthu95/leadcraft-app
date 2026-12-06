/** @jsxImportSource hono/jsx */
/**
 * Öffentliche Endpunkte ohne Login – bewusst schmal:
 *  - Upload-Link für Kunden (zeitlich begrenzt, nur zugeordnete Unterlagen, Dateityp-/Größenprüfung)
 *  - Anfrageformular der Landingpage (Honeypot, Mindestdauer, Ratenbegrenzung)
 *  - Webhooks mit HMAC-Signatur
 * Eingehende Inhalte sind Nutzerdaten: sie können weder Regeln noch Berechtigungen ändern.
 */
import { audit, nowIso, parseJson, UserError } from '../lib/core';
import { verifyHmac } from '../lib/auth';
import { CSS } from '../ui/layout';
import { ingestLead } from '../domain/leads';
import { getProject, listDocRequests, resolveUploadLink, storeAsset } from '../domain/projects';
import { advanceProject } from '../domain/assistant';
import { ctxOf, router, str, type C } from '../web';

export const pub = router();

async function rateLimited(c: C, bucket: string, max: number) {
  const ctx = ctxOf(c);
  const ip = `${bucket}:${c.req.header('cf-connecting-ip') ?? 'lokal'}`;
  const since = new Date(Date.now() - 3600_000).toISOString();
  const r = await ctx.db.prepare(`SELECT COUNT(*) n FROM login_attempts WHERE ip=? AND at>?`).bind(ip, since).first<{ n: number }>();
  if ((r?.n ?? 0) >= max) return true;
  await ctx.db.prepare(`INSERT INTO login_attempts (ip, at) VALUES (?,?)`).bind(ip, new Date().toISOString()).run();
  return false;
}

const Plain = (p: { title: string; color?: string; children?: any }) => (
  <html lang="de">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <meta name="robots" content="noindex, nofollow" />
      <title>{p.title}</title>
      <style dangerouslySetInnerHTML={{ __html: CSS + (p.color ? `.btn.gold{background:${p.color}}` : '') }} />
    </head>
    <body style="padding:0">
      <main style="max-width:520px">{p.children}</main>
    </body>
  </html>
);

pub.get('/u/:token', async (c) => {
  const ctx = ctxOf(c);
  const link = await resolveUploadLink(ctx, c.req.param('token'));
  if (!link) return c.html(<Plain title="Link abgelaufen"><h1>Dieser Link ist nicht mehr gültig.</h1><p>Bitte fordere einen neuen Link an.</p></Plain>, 410);
  const p = (await getProject(ctx, link.project_id))!;
  const ids = parseJson<string[]>(link.doc_request_ids, []);
  const docs = (await listDocRequests(ctx, p.id)).filter((d) => ids.includes(d.id));
  const color = parseJson<any>(p.client.branding, {}).primary;
  const ok = c.req.query('ok');
  return c.html(
    <Plain title={`Unterlagen für ${p.client.name}`} color={color}>
      <p class="muted small">Sichere Übermittlung an S&amp;S Leadcraft</p>
      <h1>Hallo {p.contactName},</h1>
      {ok ? <div class="flash">{ok}</div> : null}
      <p>hier kannst du die angefragten Dateien direkt hochladen. Ein Login ist nicht nötig. Der Link ist gültig bis {new Date(link.expires_at).toLocaleDateString('de-DE')}.</p>
      <div class="card">
        <b>Angefragt</b>
        <ul>
          {docs.map((d) => (
            <li>
              {d.label} – {d.status === 'freigegeben' || d.status === 'eingegangen' ? 'eingegangen ✓' : 'offen'}
            </li>
          ))}
        </ul>
      </div>
      <form method="post" enctype="multipart/form-data" class="card stack">
        <label>
          Wofür ist die Datei?
          <select name="doc">
            {docs.map((d) => (
              <option value={d.id}>{d.label}</option>
            ))}
          </select>
        </label>
        <input type="file" name="files" multiple required accept="image/*,application/pdf" />
        {docs.some((d) => d.kind === 'foto') ? (
          <label class="opt">
            <input type="checkbox" name="rights" value="1" /> Ich habe die Rechte an diesen Fotos und S&amp;S Leadcraft darf sie für Werbung (Facebook/Instagram) und meine Website verwenden.
          </label>
        ) : null}
        <button class="btn gold">Hochladen</button>
        <p class="tiny muted">Erlaubt: JPG, PNG, WebP, PDF bis 20 MB je Datei.</p>
      </form>
    </Plain>,
  );
});

pub.post('/u/:token', async (c) => {
  const ctx = ctxOf(c);
  const link = await resolveUploadLink(ctx, c.req.param('token'));
  if (!link) return c.text('Link ungültig oder abgelaufen.', 410);
  if (await rateLimited(c, 'upload', 60)) return c.text('Zu viele Uploads. Bitte später erneut versuchen.', 429);
  const fd = await c.req.formData();
  const docId = String(fd.get('doc') ?? '');
  const ids = parseJson<string[]>(link.doc_request_ids, []);
  if (!ids.includes(docId)) return c.text('Unbekannte Unterlage.', 400);
  const doc = (await listDocRequests(ctx, link.project_id)).find((d) => d.id === docId)!;
  const rights = fd.get('rights') === '1';
  const files = fd.getAll('files').filter((x): x is File => x instanceof File && x.size > 0);
  const room = link.max_files - link.used_files;
  let n = 0;
  try {
    for (const f of files.slice(0, room)) {
      const isPhoto = doc.kind === 'foto' && f.type.startsWith('image/');
      await storeAsset(ctx, link.project_id, { name: f.name, type: f.type, data: await f.arrayBuffer() }, {
        kind: doc.kind,
        uploadedBy: 'kunde',
        docRequestId: doc.id,
        // Werbefreigabe nur, wenn der Kunde sie ausdrücklich bestätigt
        usage: isPhoto && rights ? { meta_ads: true, website: true, social: true } : {},
        status: isPhoto && rights ? 'freigegeben' : 'eingegangen',
        meta: isPhoto && rights ? { freigabe: { durch: 'kunde', am: nowIso(ctx), weg: 'Upload-Link' } } : {},
      });
      n++;
    }
  } catch (e) {
    if (e instanceof UserError) return c.redirect(`/u/${c.req.param('token')}?ok=${encodeURIComponent(e.message)}`, 303);
    throw e;
  }
  await ctx.db.prepare(`UPDATE upload_links SET used_files=used_files+? WHERE id=?`).bind(n, link.id).run();
  await audit(ctx, link.project_id, 'kunde', 'upload_ueber_link', { anzahl: n, unterlage: doc.label });
  await advanceProject(ctx, link.project_id); // setzt den wartenden Schritt fort
  return c.redirect(`/u/${c.req.param('token')}?ok=${encodeURIComponent(`Danke! ${n} Datei(en) sind angekommen.`)}`, 303);
});

/** Anfrageformular der Landingpage */
pub.post('/f/:key', async (c) => {
  const ctx = ctxOf(c);
  const fd = await c.req.parseBody();
  const p = await ctx.db.prepare(`SELECT id FROM projects WHERE public_key=?`).bind(c.req.param('key')).first<{ id: string }>();
  if (!p) return c.text('Unbekanntes Formular', 404);
  const thanks = (
    <Plain title="Danke">
      <h1>Vielen Dank!</h1>
      <p>Ihre Anfrage ist eingegangen. Wir melden uns persönlich.</p>
    </Plain>
  );
  // Honeypot und Mindestdauer: Verdachtsfälle still verwerfen, aber protokollieren
  const started = Number(str(fd.t));
  if (str(fd.website) || (started && Date.now() - started < 1500)) {
    await audit(ctx, p.id, 'system', 'formular_spamverdacht');
    return c.html(thanks);
  }
  if (await rateLimited(c, 'form', 20)) return c.text('Zu viele Anfragen.', 429);
  await ingestLead(ctx, { projectId: p.id, source: 'formular', sourceDetail: 'Landingpage', name: str(fd.name).slice(0, 200), phone: str(fd.phone).slice(0, 60), email: str(fd.email).slice(0, 200), concern: str(fd.concern).slice(0, 500), objectType: str(fd.object_type).slice(0, 100), location: str(fd.location).slice(0, 120), reachability: str(fd.reachability).slice(0, 200) });
  return c.html(thanks);
});

/**
 * Allgemeiner Lead-Webhook (z. B. Formular einer externen Website, Zapier/Make, Telefonanbieter).
 * Signatur: Header X-Signature = HMAC-SHA256(WEBHOOK_SECRET, Rohdaten) als Hex.
 * Idempotent über "id" im Body.
 */
pub.post('/api/inbound/lead', async (c) => {
  const ctx = ctxOf(c);
  const secret = ctx.env.WEBHOOK_SECRET;
  if (!secret) return c.json({ error: 'Webhook nicht eingerichtet' }, 503);
  const raw = await c.req.text();
  if (!(await verifyHmac(secret, raw, c.req.header('x-signature') ?? null))) return c.json({ error: 'Signatur ungültig' }, 401);
  let b: any;
  try {
    b = JSON.parse(raw);
  } catch {
    return c.json({ error: 'JSON erwartet' }, 400);
  }
  const r = await ingestLead(ctx, {
    publicKey: typeof b.project_key === 'string' ? b.project_key : null,
    source: ['formular', 'anzeige', 'email', 'chat', 'telefon'].includes(b.source) ? b.source : 'formular',
    sourceDetail: typeof b.source_detail === 'string' ? b.source_detail.slice(0, 200) : undefined,
    name: String(b.name ?? '').slice(0, 200),
    email: String(b.email ?? '').slice(0, 200),
    phone: String(b.phone ?? '').slice(0, 60),
    concern: String(b.concern ?? '').slice(0, 2000),
    objectType: String(b.object_type ?? '').slice(0, 100),
    location: String(b.location ?? '').slice(0, 200),
    reachability: String(b.reachability ?? '').slice(0, 200),
    externalRef: b.id ? `hook:${String(b.id).slice(0, 100)}` : undefined,
    raw: { webhook: true },
  });
  return c.json({ ok: true, lead: r.id, duplicate: !r.created });
});

pub.get('/manifest.webmanifest', (c) =>
  c.json({ name: 'S&S Leadcraft', short_name: 'Leadcraft', start_url: '/', display: 'standalone', background_color: '#F7F4EE', theme_color: '#F7F4EE', lang: 'de' }),
);
