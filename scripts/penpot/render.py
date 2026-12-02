import json, sys, base64, struct, html, os
s = json.load(open(os.environ.get('SHAPES', 'shapes.json')))
ROOT = "~u00000000-0000-0000-0000-000000000000"
kids = {}
for x in s: kids.setdefault(x.get('~:parent-id'), []).append(x)
def fix(t):
    try: return t.encode('latin-1').decode('utf-8')
    except Exception: return t
defs = []; gid = [0]
def paint(fills, w, h):
    if not fills: return "none", 1
    f = fills[0]
    g = f.get('~:fill-color-gradient')
    if g:
        gid[0] += 1; i = f"g{gid[0]}"
        stops = "".join(f'<stop offset="{st.get("~:offset",0)}" stop-color="{st.get("~:color")}" stop-opacity="{st.get("~:opacity",1)}"/>' for st in g.get('~:stops', []))
        if g.get('~:type') == '~:radial':
            defs.append(f'<radialGradient id="{i}" cx="{g["~:start-x"]}" cy="{g["~:start-y"]}" r="0.7">{stops}</radialGradient>')
        else:
            defs.append(f'<linearGradient id="{i}" x1="{g["~:start-x"]}" y1="{g["~:start-y"]}" x2="{g["~:end-x"]}" y2="{g["~:end-y"]}">{stops}</linearGradient>')
        return f"url(#{i})", f.get('~:fill-opacity', 1)
    return f.get('~:fill-color', 'none'), f.get('~:fill-opacity', 1)
def stroke(c):
    st = c.get('~:strokes') or []
    if not st: return ""
    st = st[0]
    col = st.get('~:stroke-color')
    if not col: return ""
    return f' stroke="{col}" stroke-opacity="{st.get("~:stroke-opacity",1)}" stroke-width="{st.get("~:stroke-width",1)}"'
def path_d(c):
    pd = c.get('~:content')
    if isinstance(pd, dict) and '#penpot/path-data' in pd:
        b = base64.b64decode(pd['#penpot/path-data'][2:])
        out = []
        for o in range(0, len(b) - 27, 28):
            t, c1x, c1y, c2x, c2y, x, y = struct.unpack('<i6f', b[o:o+28])
            if t == 1: out.append(f"M{x:.2f} {y:.2f}")
            elif t == 2: out.append(f"L{x:.2f} {y:.2f}")
            elif t == 3: out.append(f"C{c1x:.2f} {c1y:.2f} {c2x:.2f} {c2y:.2f} {x:.2f} {y:.2f}")
            elif t == 4: out.append("Z")
        return " ".join(out)
    return ""
def draw(c, out):
    if c.get('~:hidden'): return
    t = c.get('~:type'); x = c.get('~:x') or 0; y = c.get('~:y') or 0; w = c.get('~:width') or 0; h = c.get('~:height') or 0
    op = c.get('~:opacity', 1)
    if t in ('~:frame', '~:rect'):
        fill, fo = paint(c.get('~:fills'), w, h)
        r = c.get('~:r1') or 0
        if fill != "none" or stroke(c):
            out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" fill-opacity="{fo}" opacity="{op}"{stroke(c)}/>')
    elif t == '~:circle':
        fill, fo = paint(c.get('~:fills'), w, h)
        out.append(f'<ellipse cx="{x+w/2}" cy="{y+h/2}" rx="{w/2}" ry="{h/2}" fill="{fill}" fill-opacity="{fo}" opacity="{op}"{stroke(c)}/>')
    elif t == '~:path':
        d = path_d(c)
        fill, fo = paint(c.get('~:fills'), w, h)
        st = stroke(c)
        if not st and fill == "none": st = ' stroke="#2B1E16" stroke-width="2"'
        out.append(f'<path d="{d}" fill="{fill}" fill-opacity="{fo}" opacity="{op}"{st} stroke-linecap="round" stroke-linejoin="round"/>')
    elif t == '~:text':
        for pd in c.get('~:position-data') or []:
            r = pd.get('#rect', pd)
            txt = fix(r.get('~:text', ''))
            fills = r.get('~:fills') or []
            col = fills[0].get('~:fill-color', '#000') if fills else '#000'
            fam = fix(r.get('~:font-family', 'sans-serif')).replace('"', "'")
            out.append(f'<text x="{r.get("~:x")}" y="{r.get("~:y")}" font-family="{fam}" font-size="{r.get("~:font-size")}" font-weight="{r.get("~:font-weight")}" fill="{col}" xml:space="preserve">{html.escape(txt)}</text>')
    if t in ('~:frame', '~:group'):
        clip = t == '~:frame' and c.get('~:parent-id') != ROOT
        for k in kids.get(c['~:id'], []):
            if k['~:id'] != c['~:id']: draw(k, out)
names = sys.argv[2:]; outdir = sys.argv[1]; os.makedirs(outdir, exist_ok=True)
for b in s:
    n = fix(b.get('~:name', ''))
    if b.get('~:parent-id') == ROOT and b['~:id'] != ROOT and any(n.startswith(p) for p in names) and 'caption' not in n:
        defs.clear(); out = []
        draw(b, out)
        x, y, w, h = b['~:x'], b['~:y'], b['~:width'], b['~:height']
        svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x} {y} {w} {h}" width="{w}" height="{h}"><defs>{"".join(defs)}</defs><clipPath id="clip"><rect x="{x}" y="{y}" width="{w}" height="{h}" rx="0"/></clipPath><g clip-path="url(#clip)">{"".join(out)}</g></svg>'
        fn = (n.split(' ')[0] if not n.startswith('B ') else 'B' + n.split(' ')[2]).replace('/', '_')
        open(f"{outdir}/{fn}.svg", 'w').write(svg)
        print(fn, n)
