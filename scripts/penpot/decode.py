import json, sys, re
raw = open(sys.argv[1], 'rb').read().decode('latin-1')
dec = json.JSONDecoder()
CHARS = 44
def idx_to_code(i):
    hi, lo = divmod(i, CHARS)
    return "^" + (chr(hi+48) if hi else "") + chr(lo+48) if hi else "^" + chr(lo+48)
class T:
    def __init__(s): s.cache=[]
    def cacheable(s, v, key):
        return len(v) > 3 and (key or v.startswith("~:") or v.startswith("~$") or v.startswith("~#"))
    def str(s, v, key=False):
        if v.startswith("^") and v != "^ " and len(v) <= 3:
            n = v[1:]
            i = (ord(n[0])-48)*CHARS + (ord(n[1])-48) if len(n)==2 else ord(n[0])-48
            return s.cache[i]
        if s.cacheable(v, key):
            if len(s.cache) == CHARS*CHARS: s.cache=[]
            s.cache.append(v)
        return v
    def d(s, x, key=False):
        if isinstance(x, str): return s.str(x, key)
        if isinstance(x, list):
            if x and x[0] == "^ ":
                out = {}
                it = x[1:]
                for k, v in zip(it[0::2], it[1::2]):
                    kk = s.d(k, True); out[str(kk)] = s.d(v)
                return out
            if len(x)==2 and isinstance(x[0], str) and (x[0].startswith("~#") or (x[0].startswith("^") and x[0]!="^ ")):
                tag = s.d(x[0]);
                if isinstance(tag,str) and tag.startswith("~#"):
                    return {"#"+tag[2:]: s.d(x[1])}
            return [s.d(e) for e in x]
        return x
shapes = []
for m in re.finditer(r'\["~#shape"', raw):
    try:
        obj, end = dec.raw_decode(raw, m.start())
    except Exception as e:
        continue
    t = T()
    shapes.append(t.d(obj)["#shape"])
print(len(shapes), file=sys.stderr)
json.dump(shapes, open(sys.argv[2], 'w'))
