/** @jsxImportSource hono/jsx */
import type { Child, FC } from 'hono/jsx';
import type { Card } from '../domain/assistant';

export const CSS = `
:root{--bg:#F7F4EE;--paper:#FFFFFF;--ink:#1E1C19;--muted:#6F6A61;--line:#E7E0D2;--gold:#B08D57;--gold-d:#8E6F3E;--gold-l:#F1E8D8;--ok:#3E6B4F;--warn:#9A5B13;--err:#9B2C2C;--radius:14px}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Inter,Roboto,sans-serif;padding-bottom:84px}
a{color:var(--gold-d)}h1,h2,h3{font-family:"Iowan Old Style","Palatino Linotype",Georgia,serif;font-weight:600;letter-spacing:.01em;margin:.2em 0 .4em}
h1{font-size:1.55rem}h2{font-size:1.2rem}h3{font-size:1.02rem}
header.top{position:sticky;top:0;z-index:5;background:rgba(247,244,238,.92);backdrop-filter:blur(8px);border-bottom:1px solid var(--line);padding:10px 16px;display:flex;align-items:center;gap:10px}
.brand{font-family:"Iowan Old Style",Georgia,serif;font-weight:600;color:var(--gold-d);text-decoration:none;letter-spacing:.06em;font-size:.95rem}
.demo-badge{margin-left:auto;font-size:.72rem;background:var(--gold-l);color:var(--gold-d);border:1px solid var(--gold);padding:2px 8px;border-radius:99px;text-decoration:none}
main{max-width:760px;margin:0 auto;padding:16px}
nav.bottom{position:fixed;bottom:0;left:0;right:0;background:var(--paper);border-top:1px solid var(--line);display:flex;justify-content:space-around;padding:6px 4px calc(6px + env(safe-area-inset-bottom));z-index:6}
nav.bottom a{flex:1;text-align:center;color:var(--muted);text-decoration:none;font-size:.72rem;padding:4px 0;position:relative}
nav.bottom a.on{color:var(--gold-d);font-weight:600}
nav.bottom a .ico{display:block;font-size:1.25rem;line-height:1.2}
nav.bottom .dot{position:absolute;top:0;right:28%;background:var(--err);color:#fff;border-radius:99px;font-size:.62rem;padding:0 5px}
.card{background:var(--paper);border:1px solid var(--line);border-radius:var(--radius);padding:16px;margin:0 0 12px}
.card.hero{border:1px solid var(--gold);box-shadow:0 6px 24px -14px rgba(142,111,62,.45)}
.card .eyebrow{font-size:.75rem;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
.card .q{font-size:1.06rem;margin:.35em 0 .3em}
.card .why{color:var(--muted);font-size:.9rem}
.btn{display:inline-block;background:var(--ink);color:#fff;border:0;border-radius:11px;padding:11px 16px;font:inherit;font-weight:600;text-decoration:none;cursor:pointer;min-height:44px}
.btn.gold{background:var(--gold);color:#fff}.btn.ghost{background:transparent;color:var(--ink);border:1px solid var(--line)}
.btn.small{padding:7px 11px;min-height:36px;font-size:.9rem}.btn.danger{background:var(--err)}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.row.end{justify-content:flex-end}
.muted{color:var(--muted)}.small{font-size:.86rem}.tiny{font-size:.76rem}
.pill{display:inline-block;font-size:.74rem;padding:2px 9px;border-radius:99px;border:1px solid var(--line);background:#FBF9F5;color:var(--muted);white-space:nowrap}
.pill.ok{color:var(--ok);border-color:#B9D2C1;background:#F1F7F3}.pill.warn{color:var(--warn);border-color:#E6CFAE;background:#FCF6EC}.pill.err{color:var(--err);border-color:#E5C1C1;background:#FBF1F1}.pill.gold{color:var(--gold-d);border-color:var(--gold);background:var(--gold-l)}
form.stack{display:flex;flex-direction:column;gap:12px}
label{font-weight:600;font-size:.92rem}label .muted{font-weight:400}
input[type=text],input[type=email],input[type=tel],input[type=url],input[type=password],input[type=number],input[type=date],input[type=datetime-local],select,textarea{width:100%;font:inherit;padding:11px 12px;border:1px solid var(--line);border-radius:10px;background:#FFFEFC;color:var(--ink)}
textarea{min-height:110px}
.opt{display:flex;gap:10px;align-items:flex-start;padding:11px 12px;border:1px solid var(--line);border-radius:10px;background:#FFFEFC;font-weight:400}
.opt input{margin-top:4px}
table{width:100%;border-collapse:collapse;font-size:.92rem}th,td{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:top}th{font-size:.78rem;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);font-weight:600}
td.num,th.num{text-align:right;white-space:nowrap}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px}@media(max-width:520px){.grid2{grid-template-columns:1fr}}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px}
.kpi{background:var(--paper);border:1px solid var(--line);border-radius:12px;padding:12px}.kpi b{display:block;font-size:1.3rem;font-family:"Iowan Old Style",Georgia,serif}.kpi span{font-size:.78rem;color:var(--muted)}
.list a.item{display:block;text-decoration:none;color:inherit;padding:12px 0;border-bottom:1px solid var(--line)}
.flash{background:var(--gold-l);border:1px solid var(--gold);border-radius:12px;padding:10px 14px;margin-bottom:12px}
.flash.err{background:#FBF1F1;border-color:#E5C1C1;color:var(--err)}
details{background:var(--paper);border:1px solid var(--line);border-radius:12px;padding:10px 14px;margin-bottom:10px}summary{cursor:pointer;font-weight:600}
.tabs{display:flex;gap:6px;overflow-x:auto;padding-bottom:6px;margin-bottom:10px}.tabs a{white-space:nowrap;text-decoration:none;color:var(--muted);border:1px solid var(--line);border-radius:99px;padding:6px 12px;font-size:.86rem;background:var(--paper)}.tabs a.on{color:#fff;background:var(--ink);border-color:var(--ink)}
.phone{width:280px;max-width:100%;border:10px solid #1b1b1b;border-radius:34px;overflow:hidden;background:#fff;box-shadow:0 12px 30px -16px rgba(0,0,0,.5)}
.ad-head{display:flex;gap:8px;align-items:center;padding:8px 10px;font-size:.78rem}.ad-head .av{width:26px;height:26px;border-radius:50%;background:var(--gold-l);border:1px solid var(--gold)}
.ad-text{padding:0 10px 8px;font-size:.8rem;line-height:1.35}
.ad-img{width:100%;display:block;object-fit:cover;background:#ddd}
.ad-cta{display:flex;justify-content:space-between;align-items:center;padding:8px 10px;background:#F2F2F2;font-size:.78rem}.ad-cta b{display:block}
.ad-cta span.b{background:#E4E6EB;border-radius:6px;padding:6px 10px;font-weight:600}
.story{position:relative;aspect-ratio:9/16;background:#000}.story img{width:100%;height:100%;object-fit:cover;display:block}.story .ov{position:absolute;left:0;right:0;bottom:0;padding:14px;color:#fff;background:linear-gradient(transparent,rgba(0,0,0,.7));font-size:.8rem}.story .ov .b{display:inline-block;margin-top:8px;background:#fff;color:#111;border-radius:99px;padding:6px 12px;font-weight:600}
.timeline{border-left:2px solid var(--line);margin-left:6px;padding-left:14px}.timeline div{margin-bottom:8px;font-size:.9rem}
.bar{height:8px;background:var(--line);border-radius:99px;overflow:hidden}.bar i{display:block;height:100%;background:var(--gold)}
pre.msg{white-space:pre-wrap;font:inherit;background:#FBF9F5;border:1px solid var(--line);border-radius:10px;padding:12px}
@media(min-width:900px){nav.bottom{position:static;justify-content:center;border:0;background:transparent}body{padding-bottom:0}}
`;

export interface LayoutProps {
  title: string;
  active?: string;
  demo?: boolean;
  demoTime?: string;
  flash?: { kind?: 'ok' | 'err'; text: string } | null;
  badge?: number;
  children?: Child;
}

export const Layout: FC<LayoutProps> = (p) => (
  <html lang="de">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
      <meta name="robots" content="noindex, nofollow" />
      <meta name="theme-color" content="#F7F4EE" />
      <meta name="apple-mobile-web-app-capable" content="yes" />
      <link rel="manifest" href="/manifest.webmanifest" />
      <title>{p.title} · S&amp;S Leadcraft</title>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
    </head>
    <body>
      <header class="top">
        <a class="brand" href="/">S&amp;S LEADCRAFT</a>
        {p.demo ? (
          <a class="demo-badge" href="/demo" title="Demomodus: keine echten externen Aktionen">
            Demo · {p.demoTime}
          </a>
        ) : null}
      </header>
      <main>
        {p.flash ? <div class={`flash ${p.flash.kind === 'err' ? 'err' : ''}`}>{p.flash.text}</div> : null}
        {p.children}
      </main>
      <nav class="bottom">
        {[
          ['heute', '/', '◎', 'Heute'],
          ['posteingang', '/posteingang', '✉', 'Posteingang'],
          ['projekte', '/kunden', '▤', 'Kunden'],
          ['rechnungen', '/rechnungen', '€', 'Rechnungen'],
          ['mehr', '/einstellungen', '⋯', 'Mehr'],
        ].map(([k, href, ico, label]) => (
          <a href={href} class={p.active === k ? 'on' : ''}>
            <span class="ico">{ico}</span>
            {label}
            {k === 'posteingang' && p.badge ? <span class="dot">{p.badge}</span> : null}
          </a>
        ))}
      </nav>
    </body>
  </html>
);

const KIND_LABEL: Record<string, string> = {
  anfrage: 'Neue Anfrage',
  freigabe: 'Freigabe',
  frage: 'Angabe fehlt',
  aufgabe: 'Aufgabe',
  wartet: 'Wartet auf Kunde',
  rechnung: 'Rechnung',
  fehler: 'Fehler / Prüfung',
  wiedervorlage: 'Wiedervorlage',
};

export const TaskCard: FC<{ c: Card; hero?: boolean }> = ({ c, hero }) => (
  <div class={`card ${hero ? 'hero' : ''}`}>
    <div class="eyebrow">
      {KIND_LABEL[c.kind] ?? c.kind}
      {c.clientName ? ` · ${c.clientName}` : c.projectName ? ` · ${c.projectName}` : ''}
    </div>
    {hero ? <h2 style="margin:.25em 0">{c.question ?? c.title}</h2> : <div class="q"><b>{c.title}</b>{c.question ? <div>{c.question}</div> : null}</div>}
    {hero && c.question ? <div class="muted small">{c.title}</div> : null}
    {c.why ? <p class="why">Wofür: {c.why}</p> : null}
    <div class="row" style="margin-top:10px">
      <a class={`btn ${hero ? 'gold' : 'small'}`} href={c.action.href}>
        {c.action.label}
      </a>
      {c.secondary ? (
        c.secondary.href.includes('/erledigt') ? (
          <form method="post" action={c.secondary.href} style="display:inline">
            <button class="btn ghost small">{c.secondary.label}</button>
          </form>
        ) : (
          <a class="btn ghost small" href={c.secondary.href}>
            {c.secondary.label}
          </a>
        )
      ) : null}
    </div>
  </div>
);

export const Pill: FC<{ kind?: 'ok' | 'warn' | 'err' | 'gold'; children?: Child }> = ({ kind, children }) => <span class={`pill ${kind ?? ''}`}>{children}</span>;

export const Back: FC<{ href: string; label?: string }> = ({ href, label }) => (
  <p class="small" style="margin:0 0 8px">
    <a href={href}>← {label ?? 'Zurück'}</a>
  </p>
);
