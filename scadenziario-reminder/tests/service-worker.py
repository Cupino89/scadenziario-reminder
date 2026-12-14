"""Test del service worker (public/sw.js) in Chrome, senza Next.js.

Crea un sito finto in una cartella temporanea con i file di public/, una pagina
"/" e "/dashboard/" e un file statico in /_next/static/, poi verifica: precache,
copia delle pagine, funzionamento offline, nessun salvataggio di risposte RSC,
rete prima della cache, pulizia delle cache al cambio di VERSION, manifest e icone,
notifiche push (messaggio consegnato via CDP come farebbe il servizio push).

Uso (serve Playwright per Python e un Chrome/Chromium):
    python3 tests/service-worker.py [percorso/chrome]
"""
import functools, http.server, shutil, sys, tempfile, threading, time
from pathlib import Path
from playwright.sync_api import sync_playwright

PUBLIC = Path(__file__).resolve().parent.parent / "public"
CHROME = sys.argv[1] if len(sys.argv) > 1 else None
SITE = Path(tempfile.mkdtemp(prefix="sw-test-"))
shutil.copytree(PUBLIC, SITE, dirs_exist_ok=True)
(SITE / "_next/static/chunks").mkdir(parents=True)
(SITE / "dashboard").mkdir()
PAGE = ('<!doctype html><html><head><link rel="icon" href="/icon.svg"><link rel="manifest" href="/manifest.webmanifest">'
        '<script src="/_next/static/chunks/app-abc123.js"></script></head><body><h1 id="t">Login</h1>'
        "<script>navigator.serviceWorker.register('/sw.js',{scope:'/'});</script></body></html>")
(SITE / "index.html").write_text(PAGE)
(SITE / "dashboard/index.html").write_text(PAGE.replace("Login", "Dashboard"))
(SITE / "_next/static/chunks/app-abc123.js").write_text("window.CHUNK_OK = true;")


class H(http.server.SimpleHTTPRequestHandler):
    """Stesse intestazioni di cache di Vercel/Next."""
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".webmanifest": "application/manifest+json", ".js": "application/javascript"}

    def end_headers(self):
        if self.path.startswith("/sw.js"):
            self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        elif not self.path.startswith("/_next/static/"):
            self.send_header("Cache-Control", "public, max-age=0, must-revalidate")
        super().end_headers()

    def log_message(self, *a):
        pass


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(H, directory=str(SITE)))
threading.Thread(target=server.serve_forever, daemon=True).start()
B = f"http://127.0.0.1:{server.server_port}"
import re, json
V = re.search(r'const VERSION = "(v\d+)"', (SITE / "sw.js").read_text()).group(1)
V_NEXT = "v" + str(int(V[1:]) + 1)
ok = True

def check(name, cond, extra=""):
    global ok
    ok &= bool(cond)
    print(("PASS " if cond else "FAIL ") + name + (f"  [{extra}]" if extra else ""))

try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, args=["--no-sandbox"])
        ctx = browser.new_context()
        page = ctx.new_page()
        errors = []
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))

        # 1) registrazione e precache
        page.goto(B + "/")
        page.evaluate("navigator.serviceWorker.ready")
        page.wait_for_function("navigator.serviceWorker.controller !== null || true")
        page.reload()  # ora la pagina è controllata dal SW
        controlled = page.evaluate("!!navigator.serviceWorker.controller")
        check("service worker attivo e controlla la pagina", controlled)
        keys = page.evaluate("caches.keys()")
        check("cache create con il nome versionato", set(keys) >= {f"scadenziario-static-{V}", f"scadenziario-pages-{V}"}, ",".join(keys))
        pre = page.evaluate(f"caches.open('scadenziario-static-{V}').then(c=>c.keys()).then(r=>r.map(x=>new URL(x.url).pathname))")
        check("precache: offline, manifest, icone", {"/offline.html", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/icon.svg", "/badge-96.png"} <= set(pre), ",".join(sorted(pre)))
        static = page.evaluate("caches.match('/_next/static/chunks/app-abc123.js').then(r=>!!r)")
        check("file statico Next salvato", static)

        # 2) nessuna richiesta verso altri domini o RSC viene salvata
        page.evaluate("fetch('/?_rsc=1', {headers:{RSC:'1'}}).catch(()=>null)")
        all_urls = page.evaluate("""(async()=>{const out=[];for(const n of await caches.keys()){const c=await caches.open(n);for(const r of await c.keys())out.push(r.url)}return out})()""")
        check("nessuna risposta RSC in cache", not any("_rsc" in u for u in all_urls))

        # 3) offline: pagina già vista → copia salvata; pagina mai vista → offline.html
        ctx.set_offline(True)
        page.goto(B + "/")
        check("offline: pagina già visitata servita dalla cache", page.inner_text("#t") == "Login")
        check("offline: file statico disponibile", page.evaluate("window.CHUNK_OK === true"))
        page.goto(B + "/dashboard/")
        check("offline: pagina mai visitata → pagina offline", "Sei offline" in page.content())
        ctx.set_offline(False)

        # 4) online: rete prima della cache (nuovo deploy visibile subito)
        time.sleep(1.2)
        (SITE / "index.html").write_text((SITE / "index.html").read_text().replace("Login", "Login v2"))
        page.goto(B + "/")
        check("online: si vede la versione nuova, non quella salvata", page.inner_text("#t") == "Login v2")

        # 5) cambio VERSION → le cache vecchie vengono cancellate
        sw = (SITE / "sw.js").read_text()
        (SITE / "sw.js").write_text(sw.replace(f'const VERSION = "{V}";', f'const VERSION = "{V_NEXT}";'))
        page.evaluate("navigator.serviceWorker.getRegistration().then(r=>r.update())")
        for _ in range(40):
            keys2 = page.evaluate("caches.keys()")
            if f"scadenziario-static-{V_NEXT}" in keys2 and not any(k.endswith(f"-{V}") for k in keys2): break
            time.sleep(0.25)
        check(f"aggiornamento: cache {V} eliminate, {V_NEXT} create", not any(k.endswith(f"-{V}") for k in keys2) and f"scadenziario-static-{V_NEXT}" in keys2, ",".join(keys2))

        # 6) manifest valido e icone raggiungibili
        man = page.evaluate("fetch('/manifest.webmanifest').then(r=>r.json())")
        sizes = {(i["sizes"], i.get("purpose")) for i in man["icons"]}
        check("manifest: 192 e 512 PNG + maskable", {("192x192", "any"), ("512x512", "any"), ("512x512", "maskable")} <= sizes)
        for i in man["icons"]:
            st = page.evaluate(f"fetch('{i['src']}').then(r=>r.status)")
            check(f"icona raggiungibile {i['src']}", st == 200)

        # 7) Notifiche push: messaggio consegnato al service worker come farebbe il servizio push.
        ctx.grant_permissions(["notifications"], origin=B)
        cdp = ctx.new_cdp_session(page)
        regs = []
        cdp.on("ServiceWorker.workerRegistrationUpdated", lambda e: regs.extend(e["registrations"]))
        cdp.send("ServiceWorker.enable")
        for _ in range(40):
            if regs: break
            page.wait_for_timeout(100)
        reg_id = next(r["registrationId"] for r in regs if r["scopeURL"].startswith(B))

        def push(data, done=None):
            cdp.send("ServiceWorker.deliverPushMessage", {"origin": B, "registrationId": reg_id, "data": json.dumps(data)})
            for _ in range(40):
                notes = page.evaluate("""navigator.serviceWorker.ready.then(r => r.getNotifications())
                  .then(ns => ns.map(n => ({title: n.title, body: n.body, tag: n.tag, icon: n.icon, badge: n.badge, url: n.data && n.data.url})))""")
                mine = [n for n in notes if n["tag"] == data.get("tag")]
                if mine and (done is None or done(mine)): return notes
                page.wait_for_timeout(100)
            return notes

        notes = push({"title": "Scade domani: Bollo auto", "body": "Scadenza del 15/12/2026. Tocca per aprirla.",
                      "url": "/deadlines/d1", "tag": "promemoria-1"})
        n = next((x for x in notes if x["tag"] == "promemoria-1"), None)
        check("push: notifica mostrata con titolo e testo", n and n["title"] == "Scade domani: Bollo auto" and n["body"].startswith("Scadenza del 15/12"), str(n))
        check("push: icona e icona della barra di stato", n and n["icon"].endswith("/icon-192.png") and n["badge"].endswith("/badge-96.png"))
        check("push: pagina da aprire sullo stesso sito", n and n["url"] == B + "/deadlines/d1", n and n["url"])
        notes = push({"title": "X", "body": "Y", "url": "https://sito-esterno.example/phishing", "tag": "esterno"})
        n = next((x for x in notes if x["tag"] == "esterno"), None)
        check("push: indirizzi esterni sostituiti con la dashboard", n and n["url"] == B + "/dashboard", n and n["url"])
        notes = push({"tag": "vuota"})
        n = next((x for x in notes if x["tag"] == "vuota"), None)
        check("push: messaggio senza titolo → titolo dell'app", n and n["title"] == "Scadenziario")
        notes = push({"title": "Scade domani: Bollo auto (aggiornata)", "body": "Z", "url": "/deadlines/d1", "tag": "promemoria-1"},
                     done=lambda mine: any(x["title"].endswith("(aggiornata)") for x in mine))
        same = [x for x in notes if x["tag"] == "promemoria-1"]
        check("push: stesso promemoria sostituisce la notifica, non la duplica", len(same) == 1 and same[0]["title"].endswith("(aggiornata)"))
        check("nessun errore in console", not errors, "; ".join(errors))
        browser.close()
finally:
    server.shutdown()
    shutil.rmtree(SITE, ignore_errors=True)
print("RISULTATO:", "TUTTO OK" if ok else "CI SONO ERRORI")
sys.exit(0 if ok else 1)
