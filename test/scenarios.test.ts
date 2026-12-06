import { describe, expect, it } from 'vitest';
import { fresh, later, confirmCampaignBasics, launchDanielTest, setSetting } from './helpers';
import { advanceProject, approveStep, createClientRequest, getStep } from '../src/domain/assistant';
import { uploadDemoPhotos } from '../src/domain/demo';
import { listCreatives, runOptimization, simulateDays, simulateFeedback, budgetStatus, getCampaigns, variantStats, enforceLimits } from '../src/domain/ads';
import { ingestLead, decideLead, prepareHandoff, markShared, confirmHandoff, recordOutcome, getLead } from '../src/domain/leads';
import { setFact } from '../src/domain/facts';
import { createInvoiceDraft, monthlyBillingRun, recordPayment, issueInvoice, listInvoices } from '../src/domain/billing';
import { enqueue, processOutbox } from '../src/lib/outbox';
import { getAsset, listAssets } from '../src/domain/projects';

describe('1 · Fotos fehlen, kommen am nächsten Tag, Vorschau entsteht ohne neuen Auftrag', () => {
  it('setzt genau am wartenden Schritt fort', async () => {
    const { ctx, daniel } = await fresh();
    await confirmCampaignBasics(ctx, daniel);
    let ev = await advanceProject(ctx, daniel);
    expect(ev.find((e) => e.key === 'kampagne.motive')?.state).toBe('frage');
    await approveStep(ctx, daniel, 'kampagne.text');

    await createClientRequest(ctx, daniel, { items: [{ key: 'asset:ads.bilder', label: 'Fotos' }], message: 'Bitte Fotos hochladen: {{UPLOAD_LINK}}', channel: 'whatsapp', followUpDays: 2 });
    ev = await advanceProject(ctx, daniel);
    expect(ev.find((e) => e.key === 'kampagne.motive')?.state).toBe('wartet_kunde');
    expect(await listCreatives(ctx, daniel)).toHaveLength(0);

    later(ctx, 26); // nächster Tag: Daniel lädt über den Link hoch
    await uploadDemoPhotos(ctx, daniel, { uploadedBy: 'kunde' });
    ev = await advanceProject(ctx, daniel);
    expect((await getStep(ctx, daniel, 'kampagne.motive'))?.status).toBe('erledigt');
    expect(ev.find((e) => e.key === 'kampagne.anzeigen')?.state).toBe('freigabe');
    const cr = await listCreatives(ctx, daniel);
    expect(cr).toHaveLength(2);
    // Beim Bildtest bleibt außer dem Bild alles gleich
    expect(cr[0].headline).toBe(cr[1].headline);
    expect(cr[0].primary_text).toBe(cr[1].primary_text);
    expect(cr[0].asset_id).not.toBe(cr[1].asset_id);
    const req = await ctx.db.prepare(`SELECT COUNT(*) n, SUM(status='offen') o FROM client_requests WHERE project_id=?`).bind(daniel).first<any>();
    expect(req.n).toBe(1); // kein neuer Auftrag
    expect(req.o).toBe(0); // Anfrage ist erledigt
  });
});

describe('2 · Motiv mit weniger Formularen, aber mehr qualifizierten Anfragen', () => {
  it('wartet bei zu wenig Daten und verschiebt dann begründet, ohne das Gesamtbudget zu erhöhen', async () => {
    const { ctx, daniel } = await fresh();
    await launchDanielTest(ctx, daniel);
    const limitBefore = (await budgetStatus(ctx, daniel)).limitCents;
    expect(limitBefore).toBe(100000);

    later(ctx, 24 * 8);
    await simulateDays(ctx, daniel, 9);
    const first = await runOptimization(ctx, daniel);
    expect(first[0].decision).toBe('beobachten'); // Rückmeldungen fehlen noch
    expect(first[0].reason.length).toBeGreaterThan(10);

    await simulateFeedback(ctx, daniel, 1);
    const waiting = await runOptimization(ctx, daniel);
    expect(waiting[0].decision).toBe('beobachten'); // noch zu wenig auswertbare Anfragen je Motiv
    expect(waiting[0].reason).toMatch(/erst \d+ auswertbare/);

    later(ctx, 24 * 5);
    await simulateDays(ctx, daniel, 5);
    await simulateFeedback(ctx, daniel, 1);
    const [c] = await getCampaigns(ctx, daniel);
    const stats = await variantStats(ctx, daniel, c.id);
    const A = stats.find((s) => s.label === 'Motiv A')!;
    const B = stats.find((s) => s.label === 'Motiv B')!;
    expect(A.forms).toBeGreaterThan(B.forms);
    expect(B.qualified).toBeGreaterThan(A.qualified);

    const second = await runOptimization(ctx, daniel);
    expect(second[0].decision).toBe('bevorzugen');
    expect(second[0].change!.to['Motiv B']).toBeGreaterThan(50);
    expect(second[0].reason).toContain('Gesamtbudget bleibt unverändert');
    const shares = (await listCreatives(ctx, daniel)).reduce((s: number, x: any) => s + x.budget_share_bp, 0);
    expect(shares).toBe(10000);
    expect((await budgetStatus(ctx, daniel)).limitCents).toBe(limitBefore);
    // Wiederholter Lauf am selben Tag ändert nichts
    await runOptimization(ctx, daniel);
    const n = await ctx.db.prepare(`SELECT COUNT(*) n FROM optimization_log WHERE project_id=? AND decision='bevorzugen'`).bind(daniel).first<any>();
    expect(n.n).toBe(1);
  });
});

describe('3 · Anfrage zu einem Mehrfamilienhaus', () => {
  it('geht nur an den Inhaber; Daniel erst nach Freigabe und Weiterleitung', async () => {
    const { ctx, daniel } = await fresh();
    const r = await ingestLead(ctx, { projectId: daniel, source: 'telefon', name: 'Frau Beispiel', phone: '0234 555111', concern: 'Wertgutachten Mehrfamilienhaus', objectType: 'Mehrfamilienhaus' });
    const out = (await ctx.db.prepare(`SELECT kind, payload FROM outbox WHERE project_id=?`).bind(daniel).all<any>()).results;
    expect(out.map((o) => o.kind)).toEqual(['notify']);
    expect(out[0].payload).not.toContain('0234'); // keine Kontaktdaten in der Benachrichtigung
    expect(out[0].payload).toContain('ImmoCheck NRW');
    await expect(prepareHandoff(ctx, r.id)).rejects.toThrow();
    await setFact(ctx, daniel, 'uebergabe.kontakt', 'WhatsApp: 0162 0000000', 'bestaetigt', 'test');
    await decideLead(ctx, r.id, 'zur_uebergabe');
    const h = await prepareHandoff(ctx, r.id);
    await markShared(ctx, h.id);
    const row = await ctx.db.prepare(`SELECT status FROM handoffs WHERE id=?`).bind(h.id).first<any>();
    expect(row.status).toBe('geteilt_unbestaetigt'); // Teilen-Dialog ist keine bestätigte Übergabe
  });
});

describe('5 · Doppelte Aktionen, wiederholter Monatslauf, verspäteter Abschluss', () => {
  it('rechnet und bucht alles nur einmal', async () => {
    const { ctx, daniel } = await fresh();
    await setFact(ctx, daniel, 'konditionen.honorar_monat', { cents: 49000 }, 'bestaetigt', 'test');
    await setFact(ctx, daniel, 'konditionen.zahlungsziel', '14 Tage', 'bestaetigt', 'test');
    await setFact(ctx, daniel, 'agentur.steuerstatus', 'Regelbesteuerung (19 % USt)', 'bestaetigt', 'test');
    ctx.now = new Date('2027-01-02T08:00:00Z');
    await monthlyBillingRun(ctx, '2026-12');
    await monthlyBillingRun(ctx, '2026-12');
    const monthly = (await listInvoices(ctx, daniel)).filter((i: any) => i.kind === 'wiederkehrend');
    expect(monthly).toHaveLength(1);

    const a = await createInvoiceDraft(ctx, daniel, { kind: 'einmalig', items: [{ text: 'Test', qty: 1, unit_cents: 10000 }], idemKey: 'x1' });
    const b = await createInvoiceDraft(ctx, daniel, { kind: 'einmalig', items: [{ text: 'Test', qty: 1, unit_cents: 10000 }], idemKey: 'x1' });
    expect(b).toBe(a);
    await issueInvoice(ctx, a);
    await issueInvoice(ctx, a);
    const issued = await ctx.db.prepare(`SELECT COUNT(*) n FROM outbox WHERE idempotency_key=?`).bind(`invoice_issue:${a}`).first<any>();
    expect(issued.n).toBe(1);
    await recordPayment(ctx, a, 11900, '2027-01-10', 'bank-1');
    await recordPayment(ctx, a, 11900, '2027-01-10', 'bank-1');
    const pays = await ctx.db.prepare(`SELECT COUNT(*) n FROM payments WHERE invoice_id=?`).bind(a).first<any>();
    expect(pays.n).toBe(1);

    const lead = await ingestLead(ctx, { projectId: daniel, source: 'formular', name: 'Max Spät', email: 'spaet@example.org', externalRef: 'form:1' });
    const again = await ingestLead(ctx, { projectId: daniel, source: 'formular', name: 'Max Spät', email: 'spaet@example.org', externalRef: 'form:1' });
    expect(again.created).toBe(false);
    await setFact(ctx, daniel, 'uebergabe.kontakt', 'WhatsApp: 0162 0000000', 'bestaetigt', 'test');
    await decideLead(ctx, lead.id, 'zur_uebergabe');
    const h = await prepareHandoff(ctx, lead.id);
    await markShared(ctx, h.id);
    await confirmHandoff(ctx, h.id);
    ctx.now = new Date('2027-03-01T08:00:00Z'); // Auftrag kommt erst Wochen später
    await recordOutcome(ctx, lead.id, { status: 'auftrag_gewonnen', wonValueCents: 180000 });
    const l = await getLead(ctx, lead.id);
    expect(l!.project_id).toBe(daniel);
    expect(l!.won_value_cents).toBe(180000);
    const ev = await ctx.db.prepare(`SELECT detail FROM lead_events WHERE lead_id=? ORDER BY at DESC LIMIT 1`).bind(lead.id).first<any>();
    expect(ev.detail).toMatch(/Tage nach Eingang/);
  });
});

describe('6 · Budgetlimit, Anbieterausfall, Projektende, Trennung der Projekte', () => {
  it('stoppt am Limit und Enddatum, meldet Ausfälle und hält Musterdach getrennt', async () => {
    const { ctx, daniel, muster } = await fresh();
    await launchDanielTest(ctx, daniel, 30000, 10);
    later(ctx, 24 * 12);
    await simulateDays(ctx, daniel, 12);
    await enforceLimits(ctx, daniel);
    const [c] = await getCampaigns(ctx, daniel);
    expect(c.status).toBe('beendet');
    const st = await budgetStatus(ctx, daniel);
    expect(st.spentCents).toBeLessThanOrEqual(30000);
    const endHint = await ctx.db.prepare(`SELECT body FROM inbox_items WHERE project_id=? AND title LIKE 'Kampagne beendet%'`).bind(daniel).first<any>();
    expect(endHint).toBeTruthy();

    await setSetting(ctx, 'demo_outage', 'Meta Ads');
    const job = await enqueue(ctx, { projectId: daniel, key: 'test:ausfall', kind: 'ads_budget', payload: { action: 'set_adset_budget' } });
    const res = await processOutbox(ctx, job.row.id);
    expect(res.status).toBe('fehler');
    const err = await ctx.db.prepare(`SELECT next_action FROM inbox_items WHERE project_id=? AND kind='fehler'`).bind(daniel).first<any>();
    expect(err?.next_action).toBeTruthy();

    // Trennung: Musterdach hat nichts von Daniels Kampagne
    for (const t of ['leads', 'ad_stats', 'creatives', 'campaigns', 'optimization_log']) {
      const n = await ctx.db.prepare(`SELECT COUNT(*) n FROM ${t} WHERE project_id=?`).bind(muster).first<any>();
      expect(n.n, t).toBe(0);
    }
    const dAsset = (await listAssets(ctx, daniel))[0];
    expect(await getAsset(ctx, muster, dAsset.id)).toBeNull();
  });
});

import { passesFactGuard } from '../src/domain/textgen';
describe('Faktenwächter', () => {
  it('verwirft erfundene Zahlen und Preise', () => {
    const facts = { 'kampagne.gutachtenart': 'Verkehrswertgutachten', region: 'Bochum' };
    expect(passesFactGuard('Verkehrswertgutachten in Bochum – jetzt anfragen', facts, 'ImmoCheck NRW')).toBe(true);
    expect(passesFactGuard('Gutachten ab 499 € in 48 Stunden', facts, 'ImmoCheck NRW')).toBe(false);
    expect(passesFactGuard('Kostenlose Erstberatung', facts, 'ImmoCheck NRW')).toBe(false);
  });
});
