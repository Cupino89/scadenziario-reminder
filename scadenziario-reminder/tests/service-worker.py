"""Test del service worker (public/sw.js) in Chrome, senza Next.js.

Crea un sito finto in una cartella temporanea con i file di public/, una pagina
"/" e "/dashboard/" e un file statico in /_next/static/, poi verifica: precache,
copia delle pagine, funzionamento offline, nessun salvataggio di risposte RSC,
rete prima della cache, pulizia delle cache al cambio di VERSION, manifest e icone.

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
        check("cache create con il nome versionato", set(keys) >= {"scadenziario-static-v1", "scadenziario-pages-v1"}, ",".join(keys))
        pre = page.evaluate("caches.open('scadenziario-static-v1').then(c=>c.keys()).then(r=>r.map(x=>new URL(x.url).pathname))")
        check("precache: offline, manifest, icone", {"/offline.html", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/icon.svg"} <= set(pre), ",".join(sorted(pre)))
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
        (SITE / "sw.js").write_text(sw.replace('const VERSION = "v1";', 'const VERSION = "v2";'))
        page.evaluate("navigator.serviceWorker.getRegistration().then(r=>r.update())")
        for _ in range(40):
            keys2 = page.evaluate("caches.keys()")
            if "scadenziario-static-v2" in keys2 and not any(k.endswith("-v1") for k in keys2): break
            time.sleep(0.25)
        check("aggiornamento: cache v1 eliminate, v2 create", not any(k.endswith("-v1") for k in keys2) and "scadenziario-static-v2" in keys2, ",".join(keys2))

        # 6) manifest valido e icone raggiungibili
        man = page.evaluate("fetch('/manifest.webmanifest').then(r=>r.json())")
        sizes = {(i["sizes"], i.get("purpose")) for i in man["icons"]}
        check("manifest: 192 e 512 PNG + maskable", {("192x192", "any"), ("512x512", "any"), ("512x512", "maskable")} <= sizes)
        for i in man["icons"]:
            st = page.evaluate(f"fetch('{i['src']}').then(r=>r.status)")
            check(f"icona raggiungibile {i['src']}", st == 200)
        check("nessun errore in console", not errors, "; ".join(errors))
        browser.close()
finally:
    server.shutdown()
    shutil.rmtree(SITE, ignore_errors=True)
print("RISULTATO:", "TUTTO OK" if ok else "CI SONO ERRORI")
sys.exit(0 if ok else 1)
