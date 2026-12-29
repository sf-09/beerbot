"""Builds dist/ontap-standalone.html: the whole app in one file that opens from disk.

Scripts are base64 encoded because raw minified React once broke the HTML parser.
Run: python3 tools/build-standalone.py
"""
import base64, os, re
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
PUB = os.path.join(ROOT, "public")
read = lambda f: open(os.path.join(PUB, f), encoding="utf-8").read()
b64 = lambda b: base64.b64encode(b).decode()

def swap(text, old, new):
    assert text.count(old) == 1, old
    return text.replace(old, new)

html = re.sub(r"<!-- PWA:start -->.*?<!-- PWA:end -->\n", "", read("index.html"), flags=re.S)
html = swap(html, ' from="./beer-bg.js"', "")
html = swap(html, '<link rel="icon" href="./favicon-32.png">\n', "")
css = re.sub(r'url\("\./([^"]+)"\)', lambda m: 'url("data:font/woff2;base64,%s")' % b64(open(os.path.join(PUB, "vendor", m.group(1)), "rb").read()), read("vendor/fonts.css"))
html = swap(html, '<link rel="stylesheet" href="./vendor/fonts.css">', "<style>" + css + "</style>")
db = swap(read("drinks-db.js"), "export default DRINKS_DB;", "window.__DRINKS_DB = DRINKS_DB;")
scripts = [("db", "(function(){" + db + "})();"), ("beerbg", read("beer-bg.js")), ("react", read("vendor/react.production.min.js")), ("reactdom", read("vendor/react-dom.production.min.js")), ("support", read("support.js"))]
blobs = "\n".join('<script type="application/x-ontap-b64" data-blob="%s">%s</script>' % (n, b64(c.encode())) for n, c in scripts)
boot = """<script>
document.querySelectorAll('script[data-blob]').forEach(function (el) {
  var bin = atob(el.textContent), by = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) by[i] = bin.charCodeAt(i);
  (0, eval)(new TextDecoder('utf-8').decode(by));
});
</script>"""
tags = "\n".join('<script src="./%s"></script>' % f for f in ("vendor/react.production.min.js", "vendor/react-dom.production.min.js", "support.js"))
html = swap(html, tags, blobs + "\n" + boot)
assert not re.search(r'(?:src|href)="\./', html)
os.makedirs(os.path.join(ROOT, "dist"), exist_ok=True)
out = os.path.join(ROOT, "dist", "ontap-standalone.html")
open(out, "w", encoding="utf-8").write(html)
print(os.path.normpath(out), len(html) // 1024, "KB")
