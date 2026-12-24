const sb = supabase.createClient(window.APP_CONFIG.SUPABASE_URL, window.APP_CONFIG.SUPABASE_KEY);

const VENUES = ["桐生","戸田","江戸川","平和島","多摩川","浜名湖","蒲郡","常滑","津","三国","びわこ","住之江",
  "尼崎","鳴門","丸亀","児島","宮島","徳山","下関","若松","芦屋","福岡","唐津","大村"];
const GRADES = ["SG","G1","G2","G3","一般"];
const RANKS = ["","1","2","3","4","5","6","欠場","失格","転覆","F"];
const MAN = 10000;

const $ = (id) => document.getElementById(id);
let races = [];

function esc(s){return String(s ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function opts(sel, list, first){
  sel.innerHTML = (first!==undefined?`<option value="">${first}</option>`:"") +
    list.map(v=>`<option value="${esc(v)}">${esc(v)}</option>`).join("");
}
function msg(el, text, type){ el.textContent = text; el.className = "msg " + (type||""); }
function today(){ const d=new Date(); d.setMinutes(d.getMinutes()-d.getTimezoneOffset()); return d.toISOString().slice(0,10); }
function pctTxt(v){ return v ? esc(v)+"%" : "―"; }
function yen(n){ return n==null ? "―" : Number(n).toLocaleString("ja-JP")+"円"; }

/* ---------- 画面切り替え ---------- */
function show(viewId){
  ["authView","addView","listView","predView","statsView","racerView","otherView"].forEach(v=>$(v).classList.toggle("hidden", v!==viewId));
  document.querySelectorAll(".tab").forEach(t=>t.classList.toggle("active", t.dataset.view===viewId));
  if(viewId==="listView") renderList();
  if(viewId==="statsView") renderStats();
  if(viewId==="racerView") renderRacers();
  if(viewId==="predView"){ renderPreds(); loadOfficial().then(()=>{ renderCard(); renderPicker(); autoSettle(); }).catch(()=>{}); }
  if(viewId==="otherView"){ renderVenues(); loadOfficial().then(()=>{ if(!$("otherView").classList.contains("hidden")) renderVenues(); }).catch(()=>{}); }
  window.scrollTo(0,0);
}
document.querySelectorAll(".tab").forEach(t=>t.addEventListener("click",()=>show(t.dataset.view)));

/* ---------- ログイン ---------- */
async function auth(kind){
  const email=$("email").value.trim(), password=$("password").value;
  if(!email||!password) return msg($("authMsg"),"メールアドレスとパスワードを入力してください","err");
  msg($("authMsg"), kind==="up"?"登録しています…":"ログインしています…");
  const { error } = kind==="up"
    ? await sb.auth.signUp({ email, password })
    : await sb.auth.signInWithPassword({ email, password });
  if(error){
    const m = /Invalid login/i.test(error.message) ? "メールアドレスかパスワードが違います"
      : /already registered/i.test(error.message) ? "このメールアドレスはすでに登録されています"
      : /at least 6/i.test(error.message) ? "パスワードは6文字以上にしてください"
      : "エラー：" + error.message;
    return msg($("authMsg"), m, "err");
  }
  msg($("authMsg"),"");
}
$("loginBtn").onclick = ()=>auth("in");
$("signupBtn").onclick = ()=>auth("up");
$("logoutBtn").onclick = async ()=>{ localStorage.setItem("noAutoGuest","1"); await sb.auth.signOut(); };
$("guestBtn").onclick = ()=>{ localStorage.removeItem("noAutoGuest"); startGuest(); };

// メール・パスワードなしで使う（Supabase の匿名ログイン）
async function startGuest(){
  msg($("authMsg"),"準備しています…");
  const { error } = await sb.auth.signInAnonymously();
  if(error){
    show("authView");
    msg($("authMsg"),"メールなしで始められませんでした（Supabase で匿名ログインを有効にしてください）","err");
  }
}

sb.auth.onAuthStateChange((_e, session)=>{ setTimeout(()=>applySession(session),0); });
async function applySession(session){
  const inUser = !!session;
  const guest = !!session?.user?.is_anonymous;
  $("logoutBtn").classList.toggle("hidden", !inUser || guest);
  $("tabbar").classList.toggle("hidden", !inUser);
  if(!inUser){
    races=[]; favs=new Set(); preds=[];
    if(!localStorage.getItem("noAutoGuest")) return startGuest();
    show("authView"); return;
  }
  const visible = ["addView","listView","predView","statsView","racerView","otherView"].some(v=>!$(v).classList.contains("hidden"));
  if(!visible) show("addView");
  await loadRaces();
}

/* ---------- 記録フォーム ---------- */
function buildForm(){
  opts($("fVenue"), VENUES);
  opts($("fGrade"), GRADES); $("fGrade").value="一般";
  opts($("fRaceNo"), Array.from({length:12},(_,i)=>`${i+1}`)); 
  [...$("fRaceNo").options].forEach(o=>o.textContent=o.value+"R");
  $("fDate").value = today();
  $("entryRows").innerHTML = [1,2,3,4,5,6].map(l=>`
    <div class="entry">
      <span class="lane l${l}">${l}</span>
      <input data-k="name" data-l="${l}" type="text" placeholder="選手名" list="racerNames">
      <input data-k="st" data-l="${l}" type="text" inputmode="decimal" placeholder=".15">
      <select data-k="rank" data-l="${l}">${RANKS.map(r=>`<option value="${r}">${r||"―"}</option>`).join("")}</select>
    </div>
    <div class="entry-motor">
      <span class="mlabel">モー<br>ター</span>
      <input data-k="motor" data-l="${l}" type="text" inputmode="numeric" placeholder="No.">
      <input data-k="m2" data-l="${l}" type="text" inputmode="decimal" placeholder="2連率%">
      <input data-k="m3" data-l="${l}" type="text" inputmode="decimal" placeholder="3連率%">
    </div>`).join("");
  $("entryRows").addEventListener("change", updateCombo);
}
function readEntries(){
  return [1,2,3,4,5,6].map(l=>({
    lane:l,
    name:document.querySelector(`[data-k=name][data-l="${l}"]`).value.trim(),
    st:document.querySelector(`[data-k=st][data-l="${l}"]`).value.trim(),
    rank:document.querySelector(`[data-k=rank][data-l="${l}"]`).value,
    motor:document.querySelector(`[data-k=motor][data-l="${l}"]`).value.trim(),
    m2:document.querySelector(`[data-k=m2][data-l="${l}"]`).value.trim().replace("%",""),
    m3:document.querySelector(`[data-k=m3][data-l="${l}"]`).value.trim().replace("%",""),
  }));
}
function comboOf(entries){
  const byRank = r => entries.find(e=>e.rank===String(r));
  const a=byRank(1), b=byRank(2), c=byRank(3);
  return (a&&b&&c) ? `${a.lane}-${b.lane}-${c.lane}` : "";
}
function updateCombo(){ $("comboPreview").textContent = comboOf(readEntries()) || "―"; }

$("raceForm").addEventListener("submit", async (ev)=>{
  ev.preventDefault();
  const entries = readEntries();
  const ranks = entries.map(e=>e.rank).filter(r=>/^[1-6]$/.test(r));
  if(new Set(ranks).size !== ranks.length) return msg($("formMsg"),"同じ着順が重なっています","err");
  const payoutRaw = $("fPayout").value;
  const row = {
    race_date:$("fDate").value, venue:$("fVenue").value, race_no:Number($("fRaceNo").value),
    grade:$("fGrade").value, race_name:$("fRaceName").value.trim()||null, is_final:$("fFinal").checked,
    entries, result:comboOf(entries)||null, payout: payoutRaw===""?null:Number(payoutRaw),
    memo:$("fMemo").value.trim()||null,
  };
  msg($("formMsg"),"保存しています…");
  const { data, error } = await sb.from("races").insert(row).select().single();
  if(error) return msg($("formMsg"),"保存できませんでした："+error.message,"err");
  races.unshift(data); sortRaces();
  msg($("formMsg"),`保存しました（${row.venue} ${row.race_no}R）`,"ok");
  // 同じ日・同じ場の次のレースを続けて入れやすくする
  entries.forEach(e=>{ ["name","st","rank","motor","m2","m3"].forEach(k=>document.querySelector(`[data-k=${k}][data-l="${e.lane}"]`).value=""); });
  $("fPayout").value=""; $("fMemo").value=""; $("fFinal").checked=false; $("fRaceName").value = row.race_name||"";
  if(row.race_no<12) $("fRaceNo").value = String(row.race_no+1);
  updateCombo(); window.scrollTo(0,0);
});

/* ---------- データ読み込み ---------- */
function sortRaces(){
  races.sort((a,b)=> (b.race_date.localeCompare(a.race_date)) || a.venue.localeCompare(b.venue,"ja") || (b.race_no-a.race_no));
}
async function loadFavs(){
  const { data, error } = await sb.from("favorites").select("racer_no");
  if(error){ console.error(error); return; }
  favs = new Set((data||[]).map(f=>f.racer_no));
  $("favCount").textContent = favs.size;
  if(!$("racerView").classList.contains("hidden")) renderRacers();
  if(!$("statsView").classList.contains("hidden")) renderStats();
  if(!$("listView").classList.contains("hidden")) renderList();
}
async function loadRaces(){
  loadFavs(); loadPreds();
  const { data, error } = await sb.from("races").select("*").order("race_date",{ascending:false}).limit(5000);
  if(error){ console.error(error); return; }
  races = data||[]; sortRaces();
  renderCard(); renderPicker();
  if(!$("listView").classList.contains("hidden")) renderList();
  if(!$("statsView").classList.contains("hidden")) renderStats();
}

/* ---------- 一覧 ---------- */
function buildFilters(){
  opts($("lVenue"), VENUES, "すべて");
  opts($("lGrade"), GRADES, "すべて");
  ["lVenue","lGrade","lFinal"].forEach(id=>$(id).addEventListener("change", renderList));
}
function renderList(){
  const v=$("lVenue").value, g=$("lGrade").value, f=$("lFinal").checked;
  const off = listSrc==="official";
  if(off && !official) return;
  const base = off ? official : races;
  const d = $("lDate").value, lady = $("lLady").checked;
  let list = base.filter(r=>(!v||r.venue===v)&&(!g||r.grade===g)&&(!f||r.is_final)&&(!off||f||r.race_date===d)&&(!off||!lady||r.lady));
  const total = list.length;
  list = list.slice(0, 400);
  $("listCount").textContent = base.length ? `${total}件${total>list.length?`（先頭${list.length}件を表示）`:""}` : "";
  if(!list.length){
    $("raceList").innerHTML = `<div class="card center muted">${base.length?"条件に合うレースはありません":"まだ記録がありません。「記録する」から追加しましょう"}</div>`;
    return;
  }
  $("raceList").innerHTML = list.map(r=>{
    if(r.official) return officialCard(r);
    const es = (r.entries||[]);
    const win = es.find(e=>e.rank==="1");
    const man = r.payout!=null && r.payout>=MAN;
    return `<div class="race" data-id="${r.id}">
      <div class="race-head">
        <div>
          <div class="race-title">${esc(r.venue)} ${r.race_no}R ${r.race_name?`<span class="muted">${esc(r.race_name)}</span>`:""}</div>
          <div class="race-sub">${esc(r.race_date)}
            <span class="badge ${esc(r.grade)}">${esc(r.grade)}</span>${r.is_final?`<span class="badge final">優勝戦</span>`:""}</div>
          ${r.is_final&&win?`<div class="winner">🏆 優勝：<b>${win.name?racerLabel(win.name):win.lane+"号艇"}</b></div>`:""}
        </div>
        <div class="race-right">
          <div class="combo">${esc(r.result||"―")}</div>
          <div class="payout ${man?"man":""}">${man?"万舟 ":""}${yen(r.payout)}</div>
        </div>
      </div>
      <div class="race-body">
        <table class="rtable"><tr><th>枠</th><th>選手名<br>モーター</th><th>展示ST</th><th>2連率<br>3連率</th><th>着順</th></tr>
        ${es.map(e=>`<tr><td><span class="lane l${e.lane}">${e.lane}</span></td><td>${racerLabel(e.name)}<div class="muted">${e.motor?"No."+esc(e.motor):""}</div></td><td>${esc(e.st||"―")}</td><td class="mrate">${(e.m2||e.m3)?pctTxt(e.m2)+"<br>"+pctTxt(e.m3):"―"}</td><td><b>${esc(e.rank||"―")}</b></td></tr>`).join("")}
        </table>
        ${r.memo?`<p class="muted">メモ：${esc(r.memo)}</p>`:""}
        <button class="btn btn-outline" data-predict="${r.id}">🎯 この出走表で予想する</button>
        <button class="btn-del" data-del="${r.id}">この記録を削除</button>
      </div>
    </div>`;
  }).join("");
}
function officialCard(r){
  const es = r.entries, win = es.find(e=>e.rank==="1");
  const man = r.payout!=null && r.payout>=MAN;
  return `<div class="race" data-id="${r.id}">
    <div class="race-head">
      <div>
        <div class="race-title">${esc(r.venue)} ${r.race_no}R <span class="muted">${esc(r.rtype)}</span></div>
        <div class="race-sub">${esc(r.race_date)}
          <span class="badge ${esc(r.grade)}">${esc(r.grade)}</span>${r.is_final?`<span class="badge final">優勝戦</span>`:""}${r.lady?`<span class="badge ladyb">女子戦</span>`:""}</div>
        <div class="race-sub ellip">${esc(r.race_name)}</div>
        ${r.is_final&&win?`<div class="winner">🏆 優勝：<b>${racerLabel(win.name)}</b></div>`:""}
      </div>
      <div class="race-right">
        <div class="combo">${esc(r.result||"―")}</div>
        <div class="payout ${man?"man":""}">${man?"万舟 ":""}${yen(r.payout)}</div>
        <div class="payout">${esc(r.kim)}</div>
      </div>
    </div>
    <div class="race-body">
      <p class="muted">${esc(r.weather)}・風 ${esc(r.wdir)} ${r.wsp}m・波 ${r.wave}cm</p>
      <table class="rtable"><tr><th>枠</th><th>選手名</th><th>進入</th><th>展示<br>ST</th><th>着順</th></tr>
      ${es.map(e=>`<tr><td><span class="lane l${e.lane}">${e.lane}</span></td><td>${racerLabel(e.name)}<div class="muted">${esc(e.no)}・モーター${esc(e.motor)}</div></td><td>${e.course||"―"}</td><td class="mrate">${esc(e.exh||"―")}<br>${esc(e.st||"―")}</td><td><b class="${e.rank==="1"?"a1":""}">${esc(e.rank||"―")}</b></td></tr>`).join("")}
      </table>
      <div class="pays">${Object.entries(r.pays).map(([k,[c,y]])=>`<span><b>${esc(k)}</b> ${esc(c)} ${yen(y)}</span>`).join("")}</div>
      <button class="btn btn-outline" data-opredict="${r.id}">🎯 このレースでエアー予想</button>
    </div>
  </div>`;
}
$("raceList").addEventListener("click", async (ev)=>{
  const op = ev.target.closest("[data-opredict]");
  if(op){
    const r = official.find(x=>x.id===op.dataset.opredict); if(!r) return;
    $("pDate").value = r.race_date; $("pVenue").value = r.venue; $("pRaceNo").value = String(r.race_no);
    pBets = []; renderBets(); show("predView"); renderCard(); renderPicker();
    $("pCard").scrollIntoView({behavior:"smooth", block:"start"}); return;
  }
  const pr = ev.target.closest("[data-predict]");
  if(pr) return predictFrom(pr.dataset.predict);
  const del = ev.target.closest("[data-del]");
  if(del){
    if(!confirm("この記録を削除しますか？")) return;
    const { error } = await sb.from("races").delete().eq("id", del.dataset.del);
    if(error) return alert("削除できませんでした："+error.message);
    races = races.filter(r=>r.id!==del.dataset.del); renderList(); return;
  }
  const head = ev.target.closest(".race-head");
  if(head) head.parentElement.classList.toggle("open");
});

/* ---------- 万舟率 ---------- */
function renderStats(){
  const withPay = statRaces().filter(r=>r.payout!=null);
  const manAll = withPay.filter(r=>r.payout>=MAN).length;
  const pct = (a,b)=> b? (a/b*100).toFixed(1)+"%" : "―";
  $("statsSummary").innerHTML = `
    <div class="stat"><b>${withPay.length}</b><span>配当ありの記録</span></div>
    <div class="stat"><b>${manAll}</b><span>万舟の数</span></div>
    <div class="stat"><b>${pct(manAll,withPay.length)}</b><span>全体の万舟率</span></div>`;
  if(!withPay.length){
    $("statsTable").innerHTML = `<p class="muted center">配当を入れたレースを記録すると、ここに場ごとの万舟率が出ます。</p>`;
    renderAnalysis(); return;
  }
  const map = {};
  withPay.forEach(r=>{
    const s = map[r.venue] ||= { venue:r.venue, n:0, man:0, sum:0, max:0, in1:0, inN:0 };
    s.n++; s.sum+=r.payout; s.max=Math.max(s.max,r.payout); if(r.payout>=MAN) s.man++;
    const w=(r.entries||[]).find(e=>e.rank==="1"); if(w){ s.inN++; if(w.lane===1) s.in1++; }
  });
  const rows = Object.values(map).map(s=>({...s, rate:s.man/s.n})).sort((a,b)=>b.rate-a.rate||b.n-a.n);
  const top = Math.max(...rows.map(r=>r.rate), 0.0001);
  $("statsTable").innerHTML = rows.map((s,i)=>`
    <div class="vrow">
      <div class="vrank">${i+1}</div>
      <div class="vname">${esc(s.venue)}</div>
      <div class="bar"><i style="width:${(s.rate/top*100).toFixed(1)}%"></i></div>
      <div class="vrate">${(s.rate*100).toFixed(1)}%</div>
      <div class="vsub">万舟 ${s.man}/${s.n}R ・ 平均配当 ${yen(Math.round(s.sum/s.n))} ・ 最高 ${yen(s.max)} ・ 1号艇1着率 ${pct(s.in1,s.inN)}</div>
    </div>`).join("");
  renderAnalysis();
}

/* ---------- 選手一覧 ---------- */
let favs = new Set();
const FAV_MAX = 100;
let racers = [], racersPeriod = "", racerByName = {};
const CLASSES = ["A1","A2","B1","B2"];
const normName = (n)=>String(n||"").replace(/[\s　]/g,"");
function ladyMark(r){ return r && r.sex==="女" ? `<span class="lady" title="女子選手">♡</span>` : ""; }
function classBadge(c){ return c ? `<span class="cls cls-${esc(c)}">${esc(c)}</span>` : ""; }
function racerLabel(name){
  if(!name) return "―";
  const r = racerByName[normName(name)];
  return r ? `${favs.has(r.no)?`<span class="favmark">★</span>`:""}${ladyMark(r)}<span class="${r.c==="A1"?"a1":""}">${esc(name)}</span> ${classBadge(r.c)}` : esc(name);
}
async function loadRacers(){
  try{
    const res = await fetch("racers.json?v=6");
    if(!res.ok) throw new Error(res.status);
    const d = await res.json();
    racers = d.racers || []; racersPeriod = d.period || "";
  }catch(e){ racers = []; }
  racerByName = {}; racers.forEach(r=>{ racerByName[normName(r.name)] = r; });
  $("racerNames").innerHTML = racers.map(r=>`<option value="${esc(r.name)}">${esc(r.c)} ${esc(r.branch)}</option>`).join("");
  opts($("rClass"), CLASSES, "すべて");
  const BRANCH_ORDER = ["群馬","埼玉","東京","静岡","愛知","三重","福井","滋賀","大阪","兵庫","徳島","香川","岡山","広島","山口","福岡","佐賀","長崎"];
  const bi = (b)=>{ const i=BRANCH_ORDER.indexOf(b); return i<0?99:i; };
  opts($("rBranch"), [...new Set(racers.map(r=>r.branch))].filter(Boolean).sort((a,b)=>bi(a)-bi(b)), "すべて");
  if(!$("racerView").classList.contains("hidden")) renderRacers();
  if(!$("listView").classList.contains("hidden")) renderList();
}
function renderRacers(){
  $("racerPeriod").innerHTML = racers.length ? `${esc(racersPeriod)}（${racers.length}人）・A1級は赤文字・女子選手は<span class="lady">♡</span>` : "";
  if(!racers.length){ $("racerCount").textContent=""; $("racerList").innerHTML = `<p class="muted center">選手データがまだありません。</p>`; return; }
  $("favCount").textContent = favs.size;
  const q = normName($("rSearch").value), c=$("rClass").value, b=$("rBranch").value, fo=$("rFav").checked, lo=$("rLady").checked;
  const list = racers.filter(r=>(!fo||favs.has(r.no))&&(!lo||r.sex==="女")&&(!c||r.c===c)&&(!b||r.branch===b)&&(!q||normName(r.name).includes(q)||normName(r.kana).includes(q)||String(r.no).startsWith(q)));
  $("racerCount").textContent = `${list.length}人`;
  const missing = fo ? [...favs].filter(no=>!racers.some(r=>r.no===no)) : [];
  if(fo && !list.length && !missing.length){ $("racerList").innerHTML = `<p class="muted center">お気に入りはまだいません。☆を押すと登録できます。</p>`; return; }
  const shown = list.slice(0, 300);
  $("racerList").innerHTML = shown.map(r=>`
    <div class="racer">
      <button type="button" class="rmain" data-racer="${esc(r.no)}" onclick="openRacer(this.dataset.racer)">
        <span class="rno">${esc(r.no)}</span>
        <span class="rname">${ladyMark(r)}<span class="${r.c==="A1"?"a1":""}">${esc(r.name)}</span><span class="muted rsub">${esc(r.branch)}・${esc(r.age)}歳・勝率 ${esc(r.rate)}</span></span>
        ${classBadge(r.c)}<span class="chev">›</span>
      </button>
      <button class="fav ${favs.has(r.no)?"on":""}" data-fav="${esc(r.no)}" aria-label="お気に入り">${favs.has(r.no)?"★":"☆"}</button>
    </div>`).join("") + missing.map(no=>`
    <div class="racer">
      <div class="rmain"><span class="rno">${esc(no)}</span><span class="rname muted">今期の名簿にいない選手（引退など）</span></div>
      <button class="fav on" data-fav="${esc(no)}" aria-label="お気に入り">★</button>
    </div>`).join("") + (list.length>shown.length?`<p class="muted center">ほか${list.length-shown.length}人（検索でしぼりこんでください）</p>`:"");
}
["rSearch","rClass","rBranch","rFav","rLady"].forEach(id=>$(id).addEventListener("input", renderRacers));
let favBusy = false;
$("racerList").addEventListener("click", async (ev)=>{
  const btn = ev.target.closest("[data-fav]");
  if(!btn) return;
  if(favBusy) return;
  const no = btn.dataset.fav;
  favBusy = true;
  try{
    if(favs.has(no)){
      const { error } = await sb.from("favorites").delete().eq("racer_no", no);
      if(error) return alert("解除できませんでした："+error.message);
      favs.delete(no);
    }else{
      if(favs.size >= FAV_MAX) return alert(`お気に入りは${FAV_MAX}人までです。だれかを解除してから登録してください。`);
      const { error } = await sb.from("favorites").insert({ racer_no: no });
      if(error) return alert(/上限|limit/i.test(error.message) ? `お気に入りは${FAV_MAX}人までです。` : "登録できませんでした："+error.message);
      favs.add(no);
    }
    renderRacers();
  } finally { favBusy = false; }
});

/* ---------- 選手の履歴 ---------- */
window.openRacer = openRacer;
function openRacer(no){
  const r = racers.find(x=>x.no===no); if(!r) return;
  const key = normName(r.name);
  const hist = [];
  races.forEach(rc=>(rc.entries||[]).forEach(e=>{ if(e.name && normName(e.name)===key) hist.push({rc, e}); }));
  const starts = hist.filter(h=>/^[1-6]$/.test(h.e.rank));
  const cnt = (n)=>starts.filter(h=>Number(h.e.rank)<=n).length;
  const pct = (a)=> starts.length ? (a/starts.length*100).toFixed(1)+"%" : "―";
  $("sheetTitle").innerHTML = `${favs.has(r.no)?`<span class="favmark">★</span>`:""}${ladyMark(r)}<span class="${r.c==="A1"?"a1":""}">${esc(r.name)}</span> ${classBadge(r.c)}
    <div class="muted">${esc(r.no)}・${esc(r.kana)}・${esc(r.branch)}・${esc(r.age)}歳・勝率 ${esc(r.rate)}</div>`;
  $("sheetBody").innerHTML = `
    <h3>自分の記録での成績</h3>
    <div class="summary">
      <div class="stat"><b>${hist.length}</b><span>出走</span></div>
      <div class="stat"><b>${cnt(1)}</b><span>1着</span></div>
      <div class="stat"><b>${pct(cnt(1))}</b><span>1着率</span></div>
      <div class="stat"><b>${pct(cnt(2))}</b><span>2連対率</span></div>
      <div class="stat"><b>${pct(cnt(3))}</b><span>3連対率</span></div>
      <div class="stat"><b>${esc(avgSt(hist))}</b><span>平均展示ST</span></div>
    </div>
    <h3>着順の履歴（新しい順）</h3>
    ${hist.length ? `<table class="rtable"><tr><th>日付</th><th>場・R</th><th>枠</th><th>展示ST</th><th>着順</th></tr>
      ${hist.map(({rc,e})=>`<tr><td>${esc(rc.race_date.slice(5).replace("-","/"))}<div class="muted">${esc(rc.race_date.slice(0,4))}</div></td>
        <td>${esc(rc.venue)} ${rc.race_no}R<div><span class="badge ${esc(rc.grade)}">${esc(rc.grade)}</span>${rc.is_final?`<span class="badge final">優勝戦</span>`:""}</div></td>
        <td><span class="lane l${e.lane}">${e.lane}</span></td><td>${esc(e.st||"―")}</td>
        <td><b class="${e.rank==="1"?"a1":""}">${esc(e.rank||"―")}</b></td></tr>`).join("")}</table>`
      : `<p class="muted center">この選手が出たレースはまだ記録されていません。<br>出走表に名前を入れて記録すると、ここに履歴が出ます。</p>`}`;
  $("sheetBody").insertAdjacentHTML("beforeend", `<div id="sheetOfficial"><h3>公式データでの成績</h3><p class="muted center">読み込んでいます…</p></div>`);
  loadOfficial().then(()=>{ const el=$("sheetOfficial"); if(el && !$("racerSheet").classList.contains("hidden")) el.outerHTML = officialRacerHtml(r); })
    .catch(()=>{ const el=$("sheetOfficial"); if(el) el.innerHTML = ""; });
  $("racerSheet").classList.remove("hidden");
  document.body.style.overflow="hidden";
}
function officialRacerHtml(r){
  const hist = [];
  official.forEach(rc=>rc.entries.forEach(e=>{ if(e.no===r.no) hist.push({rc,e}); }));
  const st = hist.filter(h=>/^[1-6]$/.test(h.e.rank));
  const k = n=>st.filter(h=>Number(h.e.rank)<=n).length;
  const wins = hist.filter(h=>h.rc.is_final && h.e.rank==="1");
  const shown = hist.slice(0, 40);
  return `<div id="sheetOfficial"><h3>公式データでの成績（${esc(officialPeriod())}）</h3>
    <div class="summary">
      <div class="stat"><b>${hist.length}</b><span>出走</span></div>
      <div class="stat"><b>${k(1)}</b><span>1着</span></div>
      <div class="stat"><b>${wins.length}</b><span>優勝</span></div>
      <div class="stat"><b>${pctS(k(1),st.length)}</b><span>1着率</span></div>
      <div class="stat"><b>${pctS(k(2),st.length)}</b><span>2連対率</span></div>
      <div class="stat"><b>${pctS(k(3),st.length)}</b><span>3連対率</span></div>
    </div>
    ${wins.length?`<p class="winner">🏆 優勝：${wins.map(h=>`${esc(h.rc.race_date.slice(5).replace("-","/"))} ${esc(h.rc.venue)}（${esc(h.rc.grade)}）`).join("、")}</p>`:""}
    ${hist.length ? `<table class="rtable"><tr><th>日付</th><th>場・R</th><th>枠/進入</th><th>ST</th><th>着順</th></tr>
      ${shown.map(({rc,e})=>`<tr><td>${esc(rc.race_date.slice(5).replace("-","/"))}</td>
        <td>${esc(rc.venue)} ${rc.race_no}R<div class="muted">${esc(rc.rtype)}${rc.grade!=="一般"?"・"+esc(rc.grade):""}</div></td>
        <td><span class="lane l${e.lane} mini">${e.lane}</span> ${e.course||"―"}</td><td>${esc(e.st||"―")}</td>
        <td><b class="${e.rank==="1"?"a1":""}">${esc(e.rank||"―")}</b></td></tr>`).join("")}</table>
      ${hist.length>shown.length?`<p class="muted center">新しい順に${shown.length}走を表示（全${hist.length}走）</p>`:""}`
      : `<p class="muted center">この期間の出走はありません。</p>`}</div>`;
}
function avgSt(hist){
  const v = hist.map(h=>parseFloat(String(h.e.st||"").replace(/^F/i,"").replace(/^\./,"0."))).filter(x=>!isNaN(x));
  return v.length ? "."+(v.reduce((a,b)=>a+b,0)/v.length).toFixed(2).split(".")[1] : "―";
}
function closeSheet(){ $("racerSheet").classList.add("hidden"); document.body.style.overflow=""; }
$("sheetClose").onclick = closeSheet;
$("racerSheet").addEventListener("click", ev=>{ if(ev.target.id==="racerSheet") closeSheet(); });

/* ---------- エアー予想 ---------- */
const BET_TYPES = { "3連単":3, "3連複":3, "2連単":2, "2連複":2, "単勝":1 };
const ORDERED = { "3連単":true, "2連単":true, "単勝":true };
let preds = [], pBets = [];
const comboText = (t, c)=> c.join(ORDERED[t] ? "-" : "=");

function buildPredForm(){
  opts($("pVenue"), VENUES);
  opts($("pRaceNo"), Array.from({length:12},(_,i)=>`${i+1}`));
  [...$("pRaceNo").options].forEach(o=>o.textContent=o.value+"R");
  opts($("pType"), Object.keys(BET_TYPES));
  $("pDate").value = today();
  opts($("pMode"), MODES);
  $("pType").addEventListener("change", ()=>{ pSel=[]; renderPicker(); });
  ["pDate","pVenue","pRaceNo"].forEach(id=>$(id).addEventListener("change", ()=>{ renderCard(); renderPicker(); }));
  renderCard(); renderPicker(); renderBets();
}
// 記録した出走表があれば、予想フォームに表示する
function findOfficial(d, v, n){ return official ? official.find(r=>r.race_date===d && r.venue===v && r.race_no===n) : null; }
function cardRace(){
  const d=$("pDate").value, v=$("pVenue").value, n=Number($("pRaceNo").value);
  const mine = races.find(r=>r.race_date===d && r.venue===v && r.race_no===n);
  if(mine && (mine.entries||[]).some(e=>e.name||e.st||e.motor)) return mine;
  return findOfficial(d, v, n) || mine;
}
function renderCard(){
  const r = cardRace();
  if(r && r.official){
    $("pCard").innerHTML = `<h3>出走表（公式データ）</h3>
      <p class="muted">${esc(r.race_name)}・${esc(r.rtype)}・<span class="badge ${esc(r.grade)}">${esc(r.grade)}</span>${r.lady?`<span class="badge ladyb">女子戦</span>`:""}<br>結果はかくしています。保存すると公式の払戻で自動で答え合わせします。</p>
      <table class="rtable"><tr><th>枠</th><th>選手名</th><th>展示<br>タイム</th><th>モーター</th></tr>
      ${r.entries.map(e=>`<tr><td><span class="lane l${e.lane}">${e.lane}</span></td><td>${racerLabel(e.name)}<div class="muted">${esc(e.no)}</div></td><td>${esc(e.exh||"―")}</td><td>No.${esc(e.motor||"―")}</td></tr>`).join("")}
      </table>`;
    return;
  }
  const es = (r?.entries||[]).filter(e=>e.name||e.st||e.motor);
  if(!r || !es.length){ $("pCard").innerHTML = ""; return; }
  $("pCard").innerHTML = `<h3>出走表（記録から）</h3>
    <table class="rtable"><tr><th>枠</th><th>選手名</th><th>展示ST</th><th>モーター<br>2連率</th></tr>
    ${(r.entries||[]).map(e=>`<tr><td><span class="lane l${e.lane}">${e.lane}</span></td><td>${racerLabel(e.name)}</td><td>${esc(e.st||"―")}</td><td class="mrate">${(e.motor||e.m2)?(e.motor?"No."+esc(e.motor):"―")+"<br>"+pctTxt(e.m2):"―"}</td></tr>`).join("")}
    </table>`;
}
function entryHint(){
  const r = cardRace(); if(!r) return "";
  const names = (r.entries||[]).filter(e=>e.name).map(e=>`<span class="hint"><span class="lane l${e.lane} mini">${e.lane}</span>${esc(e.name)}</span>`);
  return names.length ? `<div class="hints">${names.join("")}</div>` : "";
}
// 一覧の記録から予想へ
function predictFrom(id){
  const r = races.find(x=>x.id===id); if(!r) return;
  $("pDate").value = r.race_date; $("pVenue").value = r.venue; $("pRaceNo").value = String(r.race_no);
  show("predView"); renderCard(); renderPicker();
  $("pCard").scrollIntoView({behavior:"smooth", block:"start"});
}
const MODES = ["通常・フォーメーション","ボックス","流し（軸を1着/1艇に固定）"];
// pSel: 行ごとにえらんだ艇（Set）
let pSel = [];
function pickerRows(){
  const t=$("pType").value, n=BET_TYPES[t], m=$("pMode").selectedIndex;
  if(n===1 || m===0) return ORDERED[t] ? ["1着","2着","3着"].slice(0,n) : Array.from({length:n},(_,i)=>`${i+1}艇目`);
  if(m===1) return ["えらぶ艇"];
  return ["軸", "相手"];
}
function renderPicker(){
  const rows = pickerRows();
  while(pSel.length<rows.length) pSel.push(new Set());
  $("pPicker").innerHTML = rows.map((lab,i)=>`
    <div class="pick-row"><span class="pick-lab">${lab}</span>
      ${[1,2,3,4,5,6].map(l=>`<button type="button" class="lane l${l} pick ${pSel[i].has(l)?"sel":""}" data-pos="${i}" data-lane="${l}">${l}</button>`).join("")}
    </div>`).join("") + entryHint();
  const combos = genCombos();
  $("pPoints").textContent = combos.length ? `${combos.length}点` : "";
}
function perms(arr, k){ if(k===0) return [[]]; const out=[]; arr.forEach((v,i)=>perms(arr.filter((_,j)=>j!==i),k-1).forEach(p=>out.push([v,...p]))); return out; }
function combs(arr, k){ if(k===0) return [[]]; if(arr.length<k) return []; const [h,...r]=arr; return [...combs(r,k-1).map(c=>[h,...c]), ...combs(r,k)]; }
function genCombos(){
  const t=$("pType").value, n=BET_TYPES[t], m=$("pMode").selectedIndex, rows=pickerRows();
  const sets = rows.map((_,i)=>[...(pSel[i]||[])].sort((a,b)=>a-b));
  let list = [];
  if(n===1 || m===0){
    const prod = sets.reduce((acc,s)=>acc.flatMap(a=>s.map(v=>[...a,v])), [[]]);
    list = prod.filter(c=>new Set(c).size===c.length);
  } else if(m===1){
    list = ORDERED[t] ? perms(sets[0], n) : combs(sets[0], n);
  } else {
    const axis = sets[0], partners = sets[1].filter(v=>!axis.includes(v));
    if(axis.length!==1) return [];
    list = (ORDERED[t] ? perms(partners, n-1) : combs(partners, n-1)).map(c=>[axis[0],...c]);
  }
  if(!ORDERED[t]) list = list.map(c=>[...c].sort((a,b)=>a-b));
  const seen = new Set();
  return list.filter(c=>{ const k=c.join(); if(seen.has(k)) return false; seen.add(k); return true; });
}
$("pPicker").addEventListener("click", ev=>{
  const b = ev.target.closest("[data-lane]"); if(!b) return;
  const i = Number(b.dataset.pos), l = Number(b.dataset.lane);
  const m = $("pMode").selectedIndex, n = BET_TYPES[$("pType").value];
  const single = m===2 && n>1 && i===0; // 軸は1艇だけ
  if(pSel[i].has(l)) pSel[i].delete(l);
  else { if(single) pSel[i].clear(); pSel[i].add(l); }
  renderPicker();
});
$("pMode").addEventListener("change", ()=>{ pSel=[]; renderPicker(); });
$("pAddBet").onclick = ()=>{
  const t = $("pType").value;
  const combos = genCombos();
  if(!combos.length) return msg($("predMsg"), "艇をえらんでください（同じ艇だけの組み合わせは作れません）", "err");
  const amount = Number($("pAmount").value);
  if(!(amount>=100) || amount%100) return msg($("predMsg"), "金額は100円単位で入れてください", "err");
  if(pBets.length + combos.length > 300) return msg($("predMsg"), "1つの予想は300点までです", "err");
  combos.forEach(combo=>{
    const same = pBets.find(b=>b.type===t && comboText(t,b.combo)===comboText(t,combo));
    if(same) same.amount += amount; else pBets.push({ type:t, combo, amount });
  });
  pSel = []; renderPicker(); renderBets(); msg($("predMsg"), `${combos.length}点を追加しました`, "ok");
};
function renderBets(){
  const total = pBets.reduce((a,b)=>a+b.amount,0);
  $("pBets").innerHTML = pBets.length ? pBets.map((b,i)=>`
    <div class="bet"><span class="bet-type">${esc(b.type)}</span><b>${esc(comboText(b.type,b.combo))}</b>
      <span>${yen(b.amount)}</span><button type="button" class="bet-del" data-i="${i}" aria-label="消す">✕</button></div>`).join("")
    + `<div class="bet-total">合計 ${pBets.length}点 ${yen(total)}</div>`
    : `<p class="muted center">まだ買い目がありません</p>`;
}
$("pBets").addEventListener("click", ev=>{ const d=ev.target.closest("[data-i]"); if(d){ pBets.splice(Number(d.dataset.i),1); renderBets(); } });

$("predForm").addEventListener("submit", async ev=>{
  ev.preventDefault();
  if(!pBets.length) return msg($("predMsg"), "買い目を1つ以上追加してください", "err");
  const row = { race_date:$("pDate").value, venue:$("pVenue").value, race_no:Number($("pRaceNo").value),
    bets:pBets, memo:$("pMemo").value.trim()||null };
  msg($("predMsg"), "保存しています…");
  const off = findOfficial(row.race_date, row.venue, row.race_no);
  if(off) Object.assign(row, officialSettle(row, off));
  const { data, error } = await sb.from("predictions").insert(row).select().single();
  if(error) return msg($("predMsg"), "保存できませんでした："+error.message, "err");
  preds.unshift(data); sortPreds();
  pBets = []; renderBets(); $("pMemo").value="";
  if(off){
    const s = settle(data);
    msg($("predMsg"), `答え合わせ：結果は ${data.result}（3連単 ${yen(off.payout)}）… ${s.hit?`🎯 的中！ 払戻 ${yen(s.ret)}（投資 ${yen(s.cost)}）`:`はずれ（投資 ${yen(s.cost)}）`}`, s.hit?"ok":"err");
  } else {
    if(row.race_no<12) $("pRaceNo").value = String(row.race_no+1);
    msg($("predMsg"), `保存しました（${row.venue} ${row.race_no}R）。結果が出たら下の一覧から入れてください`, "ok");
  }
  renderCard(); renderPicker(); renderPreds();
});

// 公式データの結果・払戻から答え合わせ用の値を作る
function officialSettle(p, off){
  const top = [1,2,3].map(k=>off.entries.find(e=>e.rank===String(k))?.lane);
  const result = top.every(Boolean) ? top.join("-") : (off.result || null);
  if(!result) return {};
  const res = result.split("-").map(Number), payouts = {};
  (p.bets||[]).forEach(b=>{ if(isHit(b,res) && off.pays[b.type]) payouts[b.type] = off.pays[b.type][1]; });
  return { result, payouts };
}
// 結果待ちの予想で、公式データに結果があるものは自動で答え合わせ
let autoSettling = false;
async function autoSettle(){
  if(!official || autoSettling) return;
  autoSettling = true;
  try{
    for(const p of preds.filter(x=>!x.result)){
      const off = findOfficial(p.race_date, p.venue, p.race_no); if(!off) continue;
      const upd = officialSettle(p, off); if(!upd.result) continue;
      const { data, error } = await sb.from("predictions").update(upd).eq("id", p.id).select().single();
      if(!error && data) preds = preds.map(x=>x.id===data.id?data:x);
    }
  } finally { autoSettling = false; }
  if(!$("predView").classList.contains("hidden")) renderPreds();
}
$("pQuiz").onclick = async ()=>{
  msg($("predMsg"), "公式データを読み込んでいます…");
  await loadOfficial();
  const r = official[Math.floor(Math.random()*official.length)];
  $("pDate").value = r.race_date; $("pVenue").value = r.venue; $("pRaceNo").value = String(r.race_no);
  pBets = []; pSel = []; renderBets(); renderCard(); renderPicker();
  msg($("predMsg"), `出題：${r.race_date.replaceAll("-","/")} ${r.venue} ${r.race_no}R。買い目を決めて保存すると答え合わせします。`, "ok");
  $("pCard").scrollIntoView({behavior:"smooth", block:"start"});
};
function sortPreds(){ preds.sort((a,b)=>b.race_date.localeCompare(a.race_date) || (b.created_at||"").localeCompare(a.created_at||"")); }
async function loadPreds(){
  const { data, error } = await sb.from("predictions").select("*").order("race_date",{ascending:false}).limit(3000);
  if(error){ console.error(error); return; }
  preds = data||[]; sortPreds();
  if(!$("predView").classList.contains("hidden")) renderPreds();
}
function isHit(b, res){
  if(!res || res.length<3) return false;
  const n = BET_TYPES[b.type], top = res.slice(0,n);
  if(ORDERED[b.type]) return b.combo.every((v,i)=>v===top[i]);
  return [...top].sort((x,y)=>x-y).join() === b.combo.join();
}
function settle(p){
  const res = p.result ? p.result.split("-").map(Number) : null;
  const pay = p.payouts || {};
  let cost=0, ret=0, hit=false;
  (p.bets||[]).forEach(b=>{ cost+=b.amount; if(res && isHit(b,res)){ hit=true; ret += b.amount/100*(Number(pay[b.type])||0); } });
  return { cost, ret:Math.round(ret), hit, done:!!res };
}
function matchRace(p){ return races.find(r=>r.race_date===p.race_date && r.venue===p.venue && r.race_no===p.race_no && r.result); }

function renderPreds(){
  const done = preds.map(p=>({p, s:settle(p)})).filter(x=>x.s.done);
  const cost = done.reduce((a,x)=>a+x.s.cost,0), ret = done.reduce((a,x)=>a+x.s.ret,0);
  const hits = done.filter(x=>x.s.hit).length;
  $("predSummary").innerHTML = `
    <div class="stat"><b>${done.length}</b><span>結果ありの予想</span></div>
    <div class="stat"><b>${done.length?(hits/done.length*100).toFixed(1)+"%":"―"}</b><span>的中率</span></div>
    <div class="stat"><b class="${cost&&ret>=cost?"plus":""}">${cost?(ret/cost*100).toFixed(1)+"%":"―"}</b><span>回収率</span></div>
    <div class="stat"><b>${yen(cost)}</b><span>エアー投資</span></div>
    <div class="stat"><b>${yen(ret)}</b><span>エアー払戻</span></div>
    <div class="stat"><b class="${ret-cost>=0?"plus":"minus"}">${(ret-cost>=0?"+":"")+(ret-cost).toLocaleString("ja-JP")}円</b><span>収支</span></div>`;
  renderBreak(done);
  if(!preds.length){ $("predList").innerHTML = `<div class="card center muted">まだ予想がありません</div>`; return; }
  $("predList").innerHTML = preds.map(p=>{
    const s = settle(p);
    const res = p.result ? p.result.split("-").map(Number) : null;
    const tag = !s.done ? `<span class="badge">結果待ち</span>` : s.hit ? `<span class="badge hit">的中</span>` : `<span class="badge miss">はずれ</span>`;
    return `<div class="race pred" data-pid="${p.id}">
      <div class="race-head">
        <div><div class="race-title">${esc(p.venue)} ${p.race_no}R ${tag}</div>
          <div class="race-sub">${esc(p.race_date)}・${(p.bets||[]).length}点 ${yen(s.cost)}</div></div>
        <div class="race-right">${s.done?`<div class="combo">${esc(p.result)}</div><div class="payout ${s.ret>s.cost?"man":""}">払戻 ${yen(s.ret)}</div>`:`<div class="payout">結果を入れる ›</div>`}</div>
      </div>
      <div class="race-body">
        ${(p.bets||[]).map(b=>{ const h = res && isHit(b,res); return `<div class="bet ${h?"is-hit":""}"><span class="bet-type">${esc(b.type)}</span><b>${esc(comboText(b.type,b.combo))}</b><span>${yen(b.amount)}</span><span>${h?"🎯":""}</span></div>`; }).join("")}
        ${p.memo?`<p class="muted">メモ：${esc(p.memo)}</p>`:""}
        <div class="settle">
          <h3>結果を入れる</h3>
          <div class="grid3">
            ${[1,2,3].map(i=>`<label>${i}着<select data-r="${i}">${["",1,2,3,4,5,6].map(l=>`<option value="${l}" ${res&&res[i-1]===l?"selected":""}>${l||"―"}</option>`).join("")}</select></label>`).join("")}
          </div>
          <div class="pay-inputs"></div>
          <button type="button" class="btn" data-save="${p.id}">結果を保存</button>
          <button type="button" class="btn-del" data-pdel="${p.id}">この予想を削除</button>
        </div>
      </div>
    </div>`;
  }).join("");
  document.querySelectorAll(".pred").forEach(el=>updatePayInputs(el));
}
function renderBreak(done){
  if(!done.length){ $("predBreak").innerHTML = ""; return; }
  const byV = {}, byT = {};
  done.forEach(({p,s})=>{
    const v = byV[p.venue] ||= { k:p.venue, n:0, hit:0, cost:0, ret:0 };
    v.n++; v.cost+=s.cost; v.ret+=s.ret; if(s.hit) v.hit++;
    const res = p.result.split("-").map(Number), pay = p.payouts||{};
    (p.bets||[]).forEach(b=>{
      const t = byT[b.type] ||= { k:b.type, n:0, hit:0, cost:0, ret:0 };
      t.n++; t.cost+=b.amount;
      if(isHit(b,res)){ t.hit++; t.ret += Math.round(b.amount/100*(Number(pay[b.type])||0)); }
    });
  });
  const table = (title, unit, rows)=>`
    <h3>${title}</h3>
    <table class="rtable brk"><tr><th></th><th>${unit}</th><th>的中</th><th>投資</th><th>払戻</th><th>回収率</th></tr>
    ${rows.sort((a,b)=>b.ret/b.cost-a.ret/a.cost).map(r=>{ const rate=r.cost?r.ret/r.cost*100:0; return `<tr><td><b>${esc(r.k)}</b></td><td>${r.n}</td><td>${r.hit}</td><td>${r.cost.toLocaleString("ja-JP")}</td><td>${r.ret.toLocaleString("ja-JP")}</td><td class="${rate>=100?"rate-plus":"rate-minus"}">${rate.toFixed(1)}%</td></tr>`; }).join("")}
    </table>`;
  $("predBreak").innerHTML = table("場ごとの回収率","予想", Object.values(byV)) + table("券種ごとの回収率","点数", Object.values(byT))
    + `<p class="muted">金額の単位は円です。回収率100%以上は緑で表示します。</p>`;
}
// 当たっている券種だけ、配当（100円あたり）の入力欄を出す
function updatePayInputs(el){
  const p = preds.find(x=>x.id===el.dataset.pid); if(!p) return;
  const res = [1,2,3].map(i=>Number(el.querySelector(`[data-r="${i}"]`).value));
  const box = el.querySelector(".pay-inputs");
  if(res.some(v=>!v) || new Set(res).size<3){ box.innerHTML = `<p class="muted">1〜3着をえらぶと、当たった券種の配当を入れる欄が出ます。</p>`; return; }
  const types = [...new Set((p.bets||[]).filter(b=>isHit(b,res)).map(b=>b.type))];
  if(!types.length){ box.innerHTML = `<p class="muted">はずれです。このまま保存してください。</p>`; return; }
  const rec = matchRace(p);
  box.innerHTML = types.map(t=>{
    let v = p.payouts?.[t] ?? "";
    if(v==="" && t==="3連単" && rec && rec.result===res.join("-") && rec.payout!=null) v = rec.payout;
    return `<label>🎯 ${esc(t)}の配当（100円あたり・円）<input type="number" inputmode="numeric" min="100" data-pay="${esc(t)}" value="${esc(v)}"></label>`;
  }).join("");
}
$("predList").addEventListener("change", ev=>{ if(ev.target.matches("[data-r]")) updatePayInputs(ev.target.closest(".pred")); });
$("predList").addEventListener("click", async ev=>{
  const sv = ev.target.closest("[data-save]"), dl = ev.target.closest("[data-pdel]");
  if(sv){
    const el = sv.closest(".pred");
    const res = [1,2,3].map(i=>Number(el.querySelector(`[data-r="${i}"]`).value));
    if(res.some(v=>!v) || new Set(res).size<3) return alert("1着〜3着をちがう艇でえらんでください");
    const payouts = {};
    for(const inp of el.querySelectorAll("[data-pay]")){
      if(!inp.value) return alert(`${inp.dataset.pay}の配当を入れてください`);
      payouts[inp.dataset.pay] = Number(inp.value);
    }
    const { data, error } = await sb.from("predictions").update({ result:res.join("-"), payouts }).eq("id", el.dataset.pid).select().single();
    if(error) return alert("保存できませんでした："+error.message);
    preds = preds.map(x=>x.id===data.id?data:x); renderPreds(); return;
  }
  if(dl){
    if(!confirm("この予想を削除しますか？")) return;
    const { error } = await sb.from("predictions").delete().eq("id", dl.dataset.pdel);
    if(error) return alert("削除できませんでした："+error.message);
    preds = preds.filter(x=>x.id!==dl.dataset.pdel); renderPreds(); return;
  }
  const head = ev.target.closest(".race-head");
  if(head) head.parentElement.classList.toggle("open");
});

/* ---------- その他：24場の特徴 ---------- */
let venueFilter = "", openVenues = new Set();
function venueOfficial(name){
  const rs = official.filter(r=>r.venue===name);
  if(!rs.length) return "";
  const wp = rs.filter(r=>r.payout!=null), man = wp.filter(r=>r.payout>=MAN).length;
  const c1 = rs.filter(r=>r.entries.some(e=>e.rank==="1" && e.course===1)).length;
  const avg = wp.length ? Math.round(wp.reduce((a,r)=>a+r.payout,0)/wp.length) : null;
  const kim = {}; rs.forEach(r=>{ if(r.kim) kim[r.kim]=(kim[r.kim]||0)+1; });
  const topK = Object.entries(kim).sort((a,b)=>b[1]-a[1]).slice(0,3).map(([k,n])=>`${esc(k)} ${pctS(n,rs.length)}`).join("・");
  return `<h3>公式データ（${esc(officialPeriod())}・${rs.length}R）</h3>
    <div class="summary mine">
      <div class="stat"><b>${pctS(man,wp.length)}</b><span>万舟率</span></div>
      <div class="stat"><b>${pctS(c1,rs.length)}</b><span>1コース1着率</span></div>
      <div class="stat"><b>${yen(avg)}</b><span>3連単の平均配当</span></div>
    </div>
    <p class="muted">決まり手：${topK}</p>`;
}
function venueMine(name){
  const rs = races.filter(r=>r.venue===name);
  const withPay = rs.filter(r=>r.payout!=null);
  const man = withPay.filter(r=>r.payout>=MAN).length;
  let in1=0, inN=0;
  rs.forEach(r=>{ const w=(r.entries||[]).find(e=>e.rank==="1"); if(w){ inN++; if(w.lane===1) in1++; } });
  const ps = preds.filter(p=>p.venue===name).map(settle).filter(s=>s.done);
  const cost = ps.reduce((a,s)=>a+s.cost,0), ret = ps.reduce((a,s)=>a+s.ret,0);
  const pct = (a,b)=> b ? (a/b*100).toFixed(1)+"%" : "―";
  return `<div class="summary mine">
    <div class="stat"><b>${rs.length}</b><span>記録したレース</span></div>
    <div class="stat"><b>${pct(man,withPay.length)}</b><span>万舟率</span></div>
    <div class="stat"><b>${pct(in1,inN)}</b><span>1号艇1着率</span></div>
    <div class="stat"><b>${ps.length}</b><span>結果ありの予想</span></div>
    <div class="stat"><b>${pct(ps.filter(s=>s.hit).length, ps.length)}</b><span>予想の的中率</span></div>
    <div class="stat"><b class="${cost&&ret>=cost?"plus":""}">${pct(ret,cost)}</b><span>予想の回収率</span></div>
  </div>`;
}
function renderVenues(){
  const list = (window.VENUE_INFO||[]).filter(v=>!venueFilter || v.water===venueFilter || v.tags.includes(venueFilter));
  $("venueList").innerHTML = list.map(v=>`
    <div class="race venue-card ${openVenues.has(v.name)?"open":""}" data-vname="${esc(v.name)}">
      <div class="race-head">
        <div>
          <div class="race-title"><span class="vno">${esc(v.no)}</span>${esc(v.name)} <span class="muted">${esc(v.pref)}</span></div>
          <div class="race-sub">${v.water?`<span class="badge water-${esc(v.water)}">${esc(v.water)}</span>`:""}${v.tags.map(t=>`<span class="badge tag-${esc(t)}">${esc(t)}</span>`).join("")}</div>
        </div>
        <div class="chev">›</div>
      </div>
      <div class="vfeat">${esc(v.feature)}</div>
      <div class="race-body">
        <p class="vtip">💡 <b>狙い方：</b>${esc(v.tip)}</p>
        ${official?venueOfficial(v.name):""}
        <h3>自分の成績（${esc(v.name)}）</h3>
        ${venueMine(v.name)}
      </div>
    </div>`).join("") || `<p class="card muted center">あてはまる場がありません</p>`;
}
document.querySelector(".vfilter").addEventListener("click", ev=>{
  const c = ev.target.closest("[data-vf]"); if(!c) return;
  venueFilter = c.dataset.vf;
  document.querySelectorAll(".vfilter .chip").forEach(x=>x.classList.toggle("on", x===c));
  renderVenues();
});
$("venueList").addEventListener("click", ev=>{
  const card = ev.target.closest(".venue-card"); if(!card) return;
  card.classList.toggle("open");
  if(card.classList.contains("open")) openVenues.add(card.dataset.vname); else openVenues.delete(card.dataset.vname);
});

/* ---------- くわしい分析 ---------- */
const pctS = (a,b)=> b ? (a/b*100).toFixed(1)+"%" : "―";
function barRow(label, rate, sub, max){
  const w = max ? Math.min(100, rate/max*100) : 0;
  return `<div class="arow"><div class="alab">${label}</div><div class="bar"><i style="width:${w.toFixed(1)}%"></i></div>
    <div class="vrate">${isNaN(rate)?"―":(rate*100).toFixed(1)+"%"}</div><div class="asub">${sub}</div></div>`;
}
function stNum(st){
  const t = String(st||"").trim().toUpperCase(); if(!t) return NaN;
  const f = t.startsWith("F"), v = parseFloat(t.replace(/^F/,"").replace(/^\./,"0."));
  return isNaN(v) ? NaN : (f ? -v : v);
}
function renderAnalysis(){
  const av = $("aVenue").value;
  const rs = statRaces().filter(r=>!av || r.venue===av);
  const empty = `<p class="muted center">まだ記録がありません</p>`;

  // グレード別・レース番号別の万舟率
  const manBy = (keyFn, keys, label)=>{
    const m = {}; rs.filter(r=>r.payout!=null).forEach(r=>{ const k=keyFn(r); (m[k] ||= {n:0,man:0}); m[k].n++; if(r.payout>=MAN) m[k].man++; });
    const rows = keys.filter(k=>m[k]);
    if(!rows.length) return `<h3>${label}</h3>${empty}`;
    const max = Math.max(...rows.map(k=>m[k].man/m[k].n), 0.0001);
    return `<h3>${label}</h3>` + rows.map(k=>barRow(esc(k), m[k].man/m[k].n, `万舟 ${m[k].man}/${m[k].n}R`, max)).join("");
  };
  $("aGrade").innerHTML = manBy(r=>r.grade, GRADES, "グレード別");
  $("aRaceNo").innerHTML = manBy(r=>r.race_no+"R", Array.from({length:12},(_,i)=>`${i+1}R`), "レース番号別");

  // コース別の成績
  const c = [1,2,3,4,5,6].map(l=>({l, n:0, w1:0, w2:0, w3:0}));
  rs.forEach(r=>(r.entries||[]).forEach(e=>{
    if(!/^[1-6]$/.test(e.rank) && !["欠場","失格","転覆","F"].includes(e.rank)) return;
    if(e.rank==="欠場") return;
    const x = c[(e.course||e.lane)-1]; if(!x) return; x.n++;
    const k = Number(e.rank); if(k===1) x.w1++; if(k&&k<=2) x.w2++; if(k&&k<=3) x.w3++;
  }));
  $("aCourse").innerHTML = c.some(x=>x.n) ? `<table class="rtable brk"><tr><th>${statsSrc==="official"?"進入":"枠"}</th><th>出走</th><th>1着</th><th>1着率</th><th>2連対率</th><th>3連対率</th></tr>
    ${c.map(x=>`<tr><td><span class="lane l${x.l}">${x.l}</span></td><td>${x.n}</td><td>${x.w1}</td><td><b>${pctS(x.w1,x.n)}</b></td><td>${pctS(x.w2,x.n)}</td><td>${pctS(x.w3,x.n)}</td></tr>`).join("")}</table>` : empty;

  // 展示STと着順
  const s = [1,2,3,4,5,6].map(k=>({k, n:0, w1:0, w3:0}));
  let used = 0;
  rs.forEach(r=>{
    const es = (r.entries||[]).map(e=>({...e, v:stNum(e.st)})).filter(e=>!isNaN(e.v) && /^[1-6]$/.test(e.rank));
    if(es.length<2) return; used++;
    es.sort((a,b)=>a.v-b.v);
    es.forEach((e,i)=>{ const x=s[i]; x.n++; if(e.rank==="1") x.w1++; if(Number(e.rank)<=3) x.w3++; });
  });
  const smax = Math.max(...s.map(x=>x.n?x.w1/x.n:0), 0.0001);
  $("aSt").innerHTML = used ? s.filter(x=>x.n).map(x=>barRow(`ST${x.k}位`, x.w1/x.n, `1着 ${x.w1}/${x.n}・3連対率 ${pctS(x.w3,x.n)}`, smax)).join("")
    + `<p class="muted">展示STと着順が両方入った ${used} レースで計算。バーは1着率です。</p>` : `<p class="muted center">展示STと着順を入れたレースを記録すると、ここに出ます。</p>`;

  // お気に入り選手の成績（場のしぼりこみも反映）
  const favRows = [...favs].map(no=>racers.find(r=>r.no===no)).filter(Boolean).map(r=>{
    const key = normName(r.name);
    const hs = []; rs.forEach(rc=>(rc.entries||[]).forEach(e=>{ if(e.no ? e.no===r.no : (e.name && normName(e.name)===key)) hs.push(e); }));
    const st = hs.filter(e=>/^[1-6]$/.test(e.rank));
    const k = n=>st.filter(e=>Number(e.rank)<=n).length;
    return { r, n:hs.length, w1:k(1), w2:k(2), w3:k(3), base:st.length };
  }).filter(x=>x.n).sort((a,b)=>b.n-a.n || b.w1-a.w1);
  $("aFav").innerHTML = !favs.size ? `<p class="muted center">「選手」画面で☆を押すと、お気に入りに登録できます。</p>`
    : !favRows.length ? `<p class="muted center">お気に入り選手が出たレースは、まだ記録されていません。</p>`
    : `<table class="rtable brk favtab"><tr><th>選手</th><th>出走</th><th>1着</th><th>2連対率</th><th>3連対率</th></tr>
      ${favRows.map(x=>`<tr data-racer="${esc(x.r.no)}"><td>${ladyMark(x.r)}<span class="${x.r.c==="A1"?"a1":""}">${esc(x.r.name)}</span> ${classBadge(x.r.c)}</td><td>${x.n}</td><td>${x.w1}</td><td>${pctS(x.w2,x.base)}</td><td>${pctS(x.w3,x.base)}</td></tr>`).join("")}</table>`;
}
opts($("aVenue"), VENUES, "すべての場");
$("aVenue").addEventListener("change", renderAnalysis);
$("aFav").addEventListener("click", ev=>{ const tr = ev.target.closest("[data-racer]"); if(tr) openRacer(tr.dataset.racer); });

/* ---------- 公式データ（全レースの成績） ---------- */
let official = null, officialInfo = null, officialLoading = null;
const JCD = Object.fromEntries(VENUES.map((v,i)=>[String(i+1).padStart(2,"0"), v]));
function loadOfficial(){
  if(official) return Promise.resolve(official);
  if(officialLoading) return officialLoading;
  officialLoading = (async()=>{
    const idx = await (await fetch("data/results-index.json?v=15")).json();
    officialInfo = idx;
    const parts = await Promise.all(idx.months.map(m=>fetch("data/"+m.file+"?v=15").then(r=>r.json())));
    official = parts.flat().map(a=>{
      const [d,jcd,rno,grade,title,rtype,kim,weather,wdir,wsp,wave,lady,es,pays] = a;
      const t3 = pays["3連単"];
      const entries = es.map(e=>({ lane:e[0], no:e[1], name:e[2], rank:e[3], st:e[4], course:e[5], motor:e[6], exh:e[7] }));
      const top = [1,2,3].map(k=>entries.find(e=>e.rank===String(k))?.lane);
      return { id:`o${d}${jcd}${rno}`, official:true, race_date:d, venue:JCD[jcd], race_no:rno, grade, race_name:title, rtype,
        is_final: rtype==="優勝戦", lady:!!lady, kim, weather, wdir, wsp, wave, entries, pays,
        result: t3 ? t3[0] : (top.every(Boolean) ? top.join("-") : null), payout: t3 ? t3[1] : null };
    });
    official.sort((a,b)=>b.race_date.localeCompare(a.race_date) || a.venue.localeCompare(b.venue,"ja") || a.race_no-b.race_no);
    return official;
  })();
  return officialLoading;
}
function officialPeriod(){
  if(!officialInfo) return "";
  const ms = officialInfo.months; return `${ms[0].from.replaceAll("-","/")}〜${ms[ms.length-1].to.replaceAll("-","/")}`;
}
let listSrc = "mine", statsSrc = "mine";
function setSeg(name, src){
  document.querySelectorAll(`[data-seg="${name}"] button`).forEach(b=>b.classList.toggle("on", b.dataset.src===src));
}
document.querySelector('[data-seg="list"]').addEventListener("click", async ev=>{
  const b = ev.target.closest("[data-src]"); if(!b) return;
  listSrc = b.dataset.src; setSeg("list", listSrc);
  document.querySelectorAll("#listView .off-only").forEach(x=>x.classList.toggle("hidden", listSrc!=="official"));
  if(listSrc==="official"){
    $("raceList").innerHTML = `<div class="card center muted">公式データを読み込んでいます…</div>`; $("listCount").textContent="";
    await loadOfficial();
    if(!$("lDate").options.length){
      const days = [...new Set(official.map(r=>r.race_date))];
      $("lDate").innerHTML = days.map(d=>`<option value="${d}">${d.replaceAll("-","/")}（${"日月火水木金土"[new Date(d+"T00:00:00").getDay()]}）</option>`).join("");
    }
    $("offInfoList").textContent = `${officialPeriod()}の全${official.length.toLocaleString("ja-JP")}レース（公式の競走成績より）`;
  }
  renderList();
});
document.querySelector('[data-seg="stats"]').addEventListener("click", async ev=>{
  const b = ev.target.closest("[data-src]"); if(!b) return;
  statsSrc = b.dataset.src; setSeg("stats", statsSrc);
  if(statsSrc==="official"){
    $("statsSrcInfo").textContent = "公式データを読み込んでいます…";
    await loadOfficial();
    $("statsSrcInfo").textContent = `${officialPeriod()}の全${official.length.toLocaleString("ja-JP")}レース（公式の競走成績）から計算しています。コース別は実際の進入コースで数えます。`;
  } else $("statsSrcInfo").textContent = "自分で記録したレースから計算しています。";
  renderStats();
});
const statRaces = ()=> statsSrc==="official" && official ? official : races;
["lDate","lLady"].forEach(id=>$(id).addEventListener("change", renderList));

/* ---------- 起動 ---------- */
buildPredForm();
loadRacers();
buildForm(); buildFilters();
