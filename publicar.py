import os
BASE = os.environ["PAGES_URL"].rstrip("/")
assert BASE.startswith("https://")
import json, re, shutil
from pathlib import Path
from urllib.parse import urlsplit

root = Path("jogos")
out = Path("_site")
out.mkdir(exist_ok=True)
games = []
for folder in sorted(root.iterdir()):
    if not folder.is_dir():
        continue
    assert re.fullmatch("[a-z0-9-]+", folder.name), folder
    assert not folder.is_symlink() and not any(p.is_symlink() for p in folder.rglob("*")), folder
    meta = folder / "jogo.json"
    game = json.loads(meta.read_text(encoding="utf-8-sig")) if meta.exists() else {}
    assert set(game) <= {"title","online","android","ios","web","order","creator","controller"}, folder
    game.setdefault("title", folder.name.replace("-", " ").title())
    assert isinstance(game["title"], str) and game["title"].strip() and len(game["title"].encode("utf-16-le")) <= 160, folder
    assert isinstance(game.get("online",False), bool) and type(game.get("order",0)) == int, folder
    assert type(game.get("controller",False)) is bool, folder
    if game.get("controller"):
        assert (folder/"index.html").is_file(), "Controle requer jogo hospedado na loja"
    if (folder / "index.html").is_file():
        assert "web" not in game, folder
        shutil.copytree(folder, out / "jogos" / folder.name, dirs_exist_ok=True)
        # O Gilla já recebe aerionPadFrame e oferece remapeamento no visor.
        if game.get("controller") and folder.name != "gilla":
            import hashlib
            dest = out/"jogos"/folder.name
            pad = Path("aerion-pad.js").read_bytes()
            filename = "aerion-pad-" + hashlib.sha256(pad).hexdigest()[:12] + ".js"
            (dest/filename).write_bytes(pad)
            page = dest/"index.html"
            html = page.read_text(encoding="utf-8-sig")
            tag = '<script src="./'+filename+'"></script>'
            head = re.search(r"<head(?:\s[^>]*)?>",html,re.I)
            if head is None: head = re.match(r"\s*<!doctype[^>]+>",html,re.I)
            at = head.end() if head else 0
            page.write_text(html[:at]+tag+html[at:], encoding="utf-8")
        game["web"] = BASE + "/jogos/" + folder.name + "/"
    assert any(k in game for k in ("web","ios","android")), folder
    for k,host in [("web",None),("ios","apps.apple.com"),("android","play.google.com")]:
        if k not in game:
            continue
        url = game[k]
        u = urlsplit(url)
        assert url.startswith("https://") and u.hostname and not u.username and url.isascii() and not re.search(r'[\s\\@<>"]',url), folder
        assert not host or u.netloc == host, folder
    if "creator" in game:
        assert isinstance(game["creator"],str) and 0 < len(game["creator"]) <= 40
    for key,filename in [("icon","icon.png"),("creatorIcon","creator.jpg")]:
        icon = folder / filename
        if not icon.is_file(): continue
        from PIL import Image
        import hashlib
        with Image.open(icon) as image:
            assert image.width * image.height <= 16000000
            image.thumbnail((192,128) if key=="icon" else (80,80))
            thumb = image.convert("RGBA")
            name = folder.name + "-" + hashlib.sha256(thumb.tobytes()).hexdigest()[:12] + ".png"
            (out/"icons").mkdir(exist_ok=True)
            thumb.save(out/"icons"/name)
            game[key] = BASE + "/icons/" + name
    games.append(game)
games.sort(key=lambda g: -g.get("order",0))
raw = json.dumps(games, ensure_ascii=False, separators=(",",":")).encode()
assert len(games)<=300 and len(raw)<=131072
(out/"catalog.json").write_bytes(raw)
(out/"index.html").write_text('<meta charset="utf-8"><a href="catalog.json">Aerion · Catálogo</a>',encoding="utf-8")
print(len(games),"jogos")

