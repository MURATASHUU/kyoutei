# 公式の競走成績（Kファイル）と開催一覧ページから、アプリ用の data/results-YYYY-MM.json を作る
# 使い方: python3 -I tools/build_results.py <Kファイル(txt)のフォルダ> <開催一覧htmlのフォルダ> <出力フォルダ>
import json, os, re, sys, glob
from collections import defaultdict

txt_dir, idx_dir, out_dir = sys.argv[1:4]
GRADE = {"SGa":"SG","SG":"SG","G1a":"G1","G1b":"G1","G2a":"G2","G2b":"G2","G3a":"G3","G3b":"G3","ippan":"一般"}

def grades_for(day):
    p = os.path.join(idx_dir, f"{day}.html")
    if not os.path.exists(p): return {}
    h = open(p, encoding="utf-8").read()
    out = {}
    for tb in re.findall(r"<tbody>(.*?)</tbody>", h, re.S):
        m = re.search(r"jcd=(\d\d)", tb)
        if not m: continue
        cls = re.findall(r"is-(SGa|SG|G1a|G1b|G2a|G2b|G3a|G3b|ippan|lady|venus)\b", tb)
        g = next((GRADE[c] for c in cls if c in GRADE), "一般")
        out[m.group(1)] = (g, 1 if ("lady" in cls or "venus" in cls) else 0)
    return out

def norm_name(n):
    n = n.strip("　 ")
    return re.sub("　{2,}", "　", n).replace("　", "").replace(" ", "") if "　　" not in n else \
        "　".join(p.replace("　", "") for p in re.split("　{2,}", n))

def rank_of(tok):
    if re.fullmatch(r"0?[1-6]", tok): return str(int(tok))
    c = tok[0]
    return {"F":"F","L":"失格","K":"欠場","S":"失格"}.get(c, "失格")

PAY = {"単勝":"単勝","２連単":"2連単","２連複":"2連複","３連単":"3連単","３連複":"3連複"}
months = defaultdict(list)
files = sorted(glob.glob(os.path.join(txt_dir, "*.txt")) + glob.glob(os.path.join(txt_dir, "*.TXT")))
for f in files:
    lines = open(f, "rb").read().decode("cp932", errors="replace").splitlines()
    i = 0
    while i < len(lines):
        m = re.match(r"^(\d\d)KBGN", lines[i])
        if not m: i += 1; continue
        jcd = m.group(1); j = i + 1
        while j < len(lines) and not lines[j].startswith(jcd + "KEND"): j += 1
        block = lines[i:j]; i = j + 1
        title = ""; date = None
        for k, l in enumerate(block):
            if "競走成績" in l:
                for l2 in block[k+1:k+4]:
                    if l2.strip(): title = l2.strip().strip("　").replace("　", " ").strip(); break
            dm = re.search(r"(\d{4})/\s?(\d{1,2})/\s?(\d{1,2})", l)
            if dm and not date: date = f"{dm.group(1)}-{int(dm.group(2)):02d}-{int(dm.group(3)):02d}"
        if not date: continue
        gmap = grades_for(date.replace("-", ""))
        grade, lady = gmap.get(jcd, ("一般", 0))
        k = 0
        while k < len(block):
            hm = re.match(r"^\s+(\d{1,2})R\s+(\S+)\s.*?H(\d+)m\s+(\S+)?\s+風\s+(\S+)\s+(\d+)m\s+波\s+(\d+)cm", block[k])
            if not hm: k += 1; continue
            rno = int(hm.group(1)); rtype = hm.group(2).strip("　")
            weather, wdir, wsp, wave = (hm.group(4) or "").strip("　"), hm.group(5).strip("　"), int(hm.group(6)), int(hm.group(7))
            kim = ""
            if k + 1 < len(block) and "ﾚｰｽﾀｲﾑ" in block[k+1]:
                kim = block[k+1].split("ﾚｰｽﾀｲﾑ")[-1].strip().strip("　")
            entries = []; pays = {}; k += 3
            while k < len(block):
                l = block[k]
                em = re.match(r"^\s\s(\S{1,2})\s+(\d)\s(\d{4})\s(.{8})(.*)$", l)
                if em:
                    toks = em.group(5).split()
                    exh = toks[2] if len(toks) > 2 and re.fullmatch(r"\d\.\d\d", toks[2]) else ""
                    course = toks[3] if exh and len(toks) > 3 and re.fullmatch(r"[1-6]", toks[3]) else ""
                    st = toks[4] if course and len(toks) > 4 else ""
                    if st.startswith("0."): st = st[1:]
                    elif st.startswith("F0."): st = "F" + st[2:]
                    elif st.startswith("L"): st = ""
                    entries.append([int(em.group(2)), em.group(3), norm_name(em.group(4)), rank_of(em.group(1)), st,
                                    int(course) if course else 0, toks[0] if toks else "", exh])
                    k += 1; continue
                pm = re.match(r"^\s+(単勝|２連単|２連複|３連単|３連複)\s+([\d-]+)\s+(\d+)", l)
                if pm and PAY[pm.group(1)] not in pays: pays[PAY[pm.group(1)]] = [pm.group(2), int(pm.group(3))]
                if re.match(r"^\s+\d{1,2}R\s+\S+\s.*H\d+m", l): break
                k += 1
            if not entries: continue
            entries.sort(key=lambda e: e[0])
            months[date[:7]].append([date, jcd, rno, grade, title, rtype, kim, weather, wdir, wsp, wave, lady, entries, pays])

os.makedirs(out_dir, exist_ok=True)
index = []
for mon, rows in sorted(months.items()):
    rows.sort(key=lambda r: (r[0], r[1], r[2]))
    p = os.path.join(out_dir, f"results-{mon}.json")
    json.dump(rows, open(p, "w"), ensure_ascii=False, separators=(",", ":"))
    days = sorted({r[0] for r in rows})
    index.append({"month": mon, "file": os.path.basename(p), "races": len(rows), "from": days[0], "to": days[-1]})
    print(mon, len(rows), "races", days[0], "~", days[-1], os.path.getsize(p)//1024, "KB")
json.dump({"months": index}, open(os.path.join(out_dir, "results-index.json"), "w"), ensure_ascii=False)
