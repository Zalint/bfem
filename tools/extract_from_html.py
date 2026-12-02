#!/usr/bin/env python3
"""Reconstruit img/ et data/data.js à partir du fichier BFEM_Annales_Interactives.html.

Usage : python -X utf8 tools/extract_from_html.py chemin/vers/BFEM_Annales_Interactives.html .
"""
import base64, json, os, re, sys

src, out = sys.argv[1], sys.argv[2]
with open(src, encoding="utf-8") as f:
    html = f.read()
m = re.search(r'<script type="application/json" id="data">(.*?)</script>', html, re.S)
data = json.loads(m.group(1))

os.makedirs(os.path.join(out, "img"), exist_ok=True)
os.makedirs(os.path.join(out, "data"), exist_ok=True)

total, count = 0, 0
for d in data.values():
    for e in d["exercises"]:
        for i, im in enumerate(e["images"]):
            raw = base64.b64decode(im["src"].split(",", 1)[1])
            name = f"{e['id']}-{i + 1}.webp"
            with open(os.path.join(out, "img", name), "wb") as fh:
                fh.write(raw)
            total += len(raw)
            count += 1
            im["src"] = "img/" + name

with open(os.path.join(out, "data", "data.js"), "w", encoding="utf-8") as fh:
    fh.write("window.BFEM_DATA=" + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n")
    fh.write("window.BFEM_META=" + json.dumps({"images": count, "bytes": total}) + ";\n")
print(count, "images,", total, "octets")
