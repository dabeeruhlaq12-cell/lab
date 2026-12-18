#!/usr/bin/env python3
"""Build the gallery page (index.html) and README.md from projects.json.

Usage: python3 scripts/build.py [--site https://your-live-url]
Every project lives in its own folder as a self-contained static page,
so there is no bundler and nothing to install.
"""
import html, json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = "https://github.com/dabeeruhlaq12-cell/lab"
SITE = sys.argv[sys.argv.index("--site") + 1].rstrip("/") if "--site" in sys.argv else ""
SHOW_TECH = {"three.js", "WebGL", "Web Audio", "Camera", "Claude-aware"}

data = json.load(open(os.path.join(ROOT, "projects.json"), encoding="utf-8"))
cats, projects = data["categories"], data["projects"]
for p in projects:
    p["tags"] = [t for t in p["tech"] if t in SHOW_TECH]
    missing = not os.path.exists(os.path.join(ROOT, p["id"], "index.html"))
    if missing:
        sys.exit(f"missing page: {p['id']}/index.html")
by_cat = {c["id"]: [p for p in projects if p["category"] == c["id"]] for c in cats}
n_3d = sum(1 for p in projects if {"three.js", "WebGL"} & set(p["tech"]))
n_audio = sum(1 for p in projects if "Web Audio" in p["tech"])
e = html.escape

# ---------------------------------------------------------------- index.html
cards = []
for c in cats:
    items = by_cat[c["id"]]
    if not items:
        continue
    cards.append(f'<section class="cat" id="{c["id"]}"><h2>{e(c["name"])}<span>{len(items)}</span></h2><div class="grid">')
    for p in items:
        tags = "".join(f"<i>{e(t)}</i>" for t in p["tags"])
        cards.append(
            f'<a class="card" href="{p["id"]}/" data-q="{e((p["title"]+" "+p["blurb"]+" "+" ".join(p["tech"])).lower())}">'
            f'<figure><img loading="lazy" src="assets/screens/{p["id"]}.jpg" alt="Screenshot of {e(p["title"])}" width="640" height="400"></figure>'
            f'<h3>{e(p["title"])}</h3><p>{e(p["blurb"])}</p><div class="tags">{tags}</div></a>')
    cards.append("</div></section>")
chips = "".join(f'<a href="#{c["id"]}">{e(c["name"].split(":")[0])}</a>' for c in cats if by_cat[c["id"]])

page = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dabeer's Lab: {len(projects)} interactive things, built with Claude</title>
<meta name="description" content="Learning labs, games, music tools, generative worlds and product prototypes. Every page is a single static file that runs in the browser.">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,700&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root{{--bg:#f6f1e7;--ink:#1d1a16;--mute:#6b6257;--line:#e2d8c6;--card:#fffdf8;--acc:#c8471f}}
*{{box-sizing:border-box}}html{{scroll-behavior:smooth}}
body{{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 Inter,system-ui,sans-serif}}
.wrap{{max-width:1180px;margin:0 auto;padding:0 22px}}
header{{padding:72px 0 28px}}
.kicker{{font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:var(--acc);font-weight:600}}
h1{{font:700 clamp(40px,6vw,76px)/1.02 Fraunces,Georgia,serif;margin:.25em 0 .3em;letter-spacing:-.02em}}
.lede{{max-width:640px;font-size:19px;color:#3a342d}}
.stats{{display:flex;gap:28px;flex-wrap:wrap;margin:26px 0 6px;color:var(--mute);font-size:14px}}
.stats b{{display:block;font:700 30px Fraunces,serif;color:var(--ink)}}
nav{{position:sticky;top:0;z-index:5;background:color-mix(in srgb,var(--bg) 92%,transparent);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}}
nav .wrap{{display:flex;gap:8px;align-items:center;padding-top:12px;padding-bottom:12px;overflow-x:auto}}
nav a{{white-space:nowrap;text-decoration:none;color:var(--ink);font-size:14px;padding:6px 12px;border:1px solid var(--line);border-radius:99px;background:var(--card)}}
nav a:hover{{border-color:var(--ink)}}
nav input{{margin-left:auto;min-width:170px;font:inherit;font-size:14px;padding:6px 12px;border:1px solid var(--line);border-radius:99px;background:var(--card)}}
.cat{{padding:44px 0 8px}}
.cat h2{{font:600 28px Fraunces,serif;margin:0 0 18px;display:flex;align-items:baseline;gap:10px}}
.cat h2 span{{font:500 14px Inter;color:var(--mute)}}
.grid{{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:18px}}
.card{{display:block;text-decoration:none;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden;transition:transform .15s,box-shadow .15s}}
.card:hover{{transform:translateY(-3px);box-shadow:0 10px 30px -12px rgba(60,40,10,.35)}}
.card figure{{margin:0;aspect-ratio:16/10;overflow:hidden;background:#ddd;border-bottom:1px solid var(--line)}}
.card img{{width:100%;height:100%;object-fit:cover;display:block}}
.card h3{{margin:14px 16px 4px;font-size:17px}}
.card p{{margin:0 16px 12px;color:#4a433b;font-size:14.5px}}
.tags{{margin:0 16px 16px;display:flex;flex-wrap:wrap;gap:6px}}
.tags i{{font-style:normal;font-size:12px;padding:2px 8px;border-radius:6px;background:#f0e7d6;color:#5b4e3d}}
.hidden{{display:none}}
footer{{margin-top:60px;padding:36px 0 60px;border-top:1px solid var(--line);color:var(--mute);font-size:14px}}
footer a{{color:var(--ink)}}
</style>
</head>
<body>
<header class="wrap">
<div class="kicker">Dabeer Ul Haq · Ujjain, India</div>
<h1>The Lab</h1>
<p class="lede">{len(projects)} interactive things I designed and built with Claude: labs that explain how AI, chips and physics work, games, Indian-music instruments, generative worlds and product prototypes. Each one is a single static page that runs in your browser.</p>
<div class="stats"><div><b>{len(projects)}</b>pages</div><div><b>{n_3d}</b>in 3D</div><div><b>{n_audio}</b>make sound</div><div><b>0</b>build steps</div></div>
</header>
<nav><div class="wrap">{chips}<input type="search" id="q" placeholder="Search the lab" aria-label="Search the lab"></div></nav>
<main class="wrap">
{''.join(cards)}
</main>
<footer class="wrap">
<p>Built by <a href="https://github.com/dabeeruhlaq12-cell">Dabeer Ul Haq</a> with Claude. I bring the idea, the domain knowledge and the taste; Claude writes most of the code; I test, push back and iterate until it works. Source for every page: <a href="{REPO}">{REPO.replace('https://','')}</a>.</p>
<p>More: <a href="https://github.com/dabeeruhlaq12-cell/Jawabdeh">Jawabdeh</a> (civic guide for 30 Indian cities) · <a href="https://github.com/dabeeruhlaq12-cell/frankl-upper-layers">Frankl upper layers</a> (AI-assisted maths with Lean proofs).</p>
<p>Product demos use sample data only. Pages marked “Claude-aware” have extra AI features when opened inside Claude; everything else works anywhere.</p>
</footer>
<script>
const q=document.getElementById('q');
q.addEventListener('input',()=>{{const v=q.value.trim().toLowerCase();
document.querySelectorAll('.card').forEach(c=>c.classList.toggle('hidden',v&&!c.dataset.q.includes(v)));
document.querySelectorAll('.cat').forEach(s=>s.classList.toggle('hidden',!s.querySelector('.card:not(.hidden)')));}});
</script>
</body>
</html>
"""
open(os.path.join(ROOT, "index.html"), "w", encoding="utf-8").write(page)

# ---------------------------------------------------------------- README.md
import re
def gh_slug(t):
    return re.sub(r'[^a-z0-9 -]', '', t.lower()).replace(' ', '-')

def live(p):
    return f"{SITE}/{p['id']}/" if SITE else f"{p['id']}/index.html"

md = [f"# The Lab\n",
      f"**{len(projects)} interactive things I designed and built with Claude**: labs that explain how AI, chips and physics work, games, Indian-music instruments, generative worlds and product prototypes.\n",
      (f"### ▶ [Open the live gallery]({SITE})\n" if SITE else ""),
      f"Every project is one static page in its own folder. No framework, no build step: open `index.html` in a browser, or run `python3 -m http.server` in this folder and visit `localhost:8000`.\n",
      f"| {len(projects)} pages | {n_3d} in 3D | {n_audio} make sound | 0 build steps |\n|:-:|:-:|:-:|:-:|\n",
      "## Contents\n", " · ".join(f"[{c['name'].split(':')[0]}](#{gh_slug(c['name'])})" for c in cats if by_cat[c['id']]) + "\n"]
for c in cats:
    items = by_cat[c["id"]]
    if not items:
        continue
    md.append(f"\n## {c['name']}\n\n<table>")
    for i in range(0, len(items), 3):
        md.append("<tr>")
        for p in items[i:i+3]:
            tags = " · ".join(p["tags"])
            md.append(f'<td width="33%" valign="top"><a href="{live(p)}"><img src="assets/screens/{p["id"]}.jpg" alt="{e(p["title"])}"></a><br><b><a href="{live(p)}">{e(p["title"])}</a></b><br><sub>{e(p["blurb"])}</sub>' + (f"<br><sub><i>{e(tags)}</i></sub>" if tags else "") + f' <sub>· <a href="{p["id"]}/">source</a></sub></td>')
        md.append("</tr>")
    md.append("</table>\n")
md.append("""
## How these were made

I'm a business operator (event infrastructure and event cooling in Ujjain) who builds software by directing AI. For each page I bring the problem, the domain rules and the taste: what it should teach, how it should feel, what is wrong with the first draft. Claude writes most of the code. I test each version, push back, and iterate until it does what I wanted.

- **Self-contained:** each page is one HTML file (a few have a small data or script file beside it). Libraries such as three.js load from public CDNs.
- **Sample data only:** product demos (gym ERP, hotel register, cooling planner, site simulator) run on made-up data. No real customer or company records are in this repo.
- **Claude-aware pages:** a few pages gain extra features (AI answers, saved progress) when opened inside Claude. Outside Claude they fall back gracefully.
- **Regenerate the gallery:** `python3 scripts/build.py --site <live-url>` rebuilds `index.html` and this README from `projects.json`.

## Also on my GitHub

- [Jawabdeh](https://github.com/dabeeruhlaq12-cell/Jawabdeh): who is responsible for a civic problem in 30 Indian cities, and how to get it fixed.
- [Frankl upper layers](https://github.com/dabeeruhlaq12-cell/frankl-upper-layers): AI-assisted combinatorics note with Lean 4 proofs checked in CI.
- [Le Petit Orchestre](https://github.com/dabeeruhlaq12-cell/le-petit-orchestre): a theme plugin for the Claude apps.

## License

Code is MIT licensed (see [LICENSE](LICENSE)). The GSE and Breeze names and brand marks belong to their companies and are not covered by the licence.
""")
open(os.path.join(ROOT, "README.md"), "w", encoding="utf-8").write("\n".join(md))
print(f"built index.html and README.md for {len(projects)} projects" + (f" (site: {SITE})" if SITE else ""))
