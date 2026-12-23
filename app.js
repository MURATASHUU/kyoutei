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
  ["authView","addView","listView","statsView","racerView"].forEach(v=>$(v).classList.toggle("hidden", v!==viewId));
  document.querySelectorAll(".tab").forEach(t=>t.classList.toggle("active", t.dataset.view===viewId));
  if(viewId==="listView") renderList();
  if(viewId==="statsView") renderStats();
  if(viewId==="racerView") renderRacers();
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
    races=[]; favs=new Set();
    if(!localStorage.getItem("noAutoGuest")) return startGuest();
    show("authView"); return;
  }
  const visible = ["addView","listView","statsView","racerView"].some(v=>!$(v).classList.contains("hidden"));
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
  if(!$("listView").classList.contains("hidden")) renderList();
}
async function loadRaces(){
  loadFavs();
  const { data, error } = await sb.from("races").select("*").order("race_date",{ascending:false}).limit(5000);
  if(error){ console.error(error); return; }
  races = data||[]; sortRaces();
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
  const list = races.filter(r=>(!v||r.venue===v)&&(!g||r.grade===g)&&(!f||r.is_final));
  $("listCount").textContent = races.length ? `${list.length}件` : "";
  if(!list.length){
    $("raceList").innerHTML = `<div class="card center muted">${races.length?"条件に合う記録はありません":"まだ記録がありません。「記録する」から追加しましょう"}</div>`;
    return;
  }
  $("raceList").innerHTML = list.map(r=>{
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
        <button class="btn-del" data-del="${r.id}">この記録を削除</button>
      </div>
    </div>`;
  }).join("");
}
$("raceList").addEventListener("click", async (ev)=>{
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
  const withPay = races.filter(r=>r.payout!=null);
  const manAll = withPay.filter(r=>r.payout>=MAN).length;
  const pct = (a,b)=> b? (a/b*100).toFixed(1)+"%" : "―";
  $("statsSummary").innerHTML = `
    <div class="stat"><b>${withPay.length}</b><span>配当ありの記録</span></div>
    <div class="stat"><b>${manAll}</b><span>万舟の数</span></div>
    <div class="stat"><b>${pct(manAll,withPay.length)}</b><span>全体の万舟率</span></div>`;
  if(!withPay.length){
    $("statsTable").innerHTML = `<p class="muted center">配当を入れたレースを記録すると、ここに場ごとの万舟率が出ます。</p>`;
    return;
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
  $("racerSheet").classList.remove("hidden");
  document.body.style.overflow="hidden";
}
function avgSt(hist){
  const v = hist.map(h=>parseFloat(String(h.e.st||"").replace(/^F/i,"").replace(/^\./,"0."))).filter(x=>!isNaN(x));
  return v.length ? "."+(v.reduce((a,b)=>a+b,0)/v.length).toFixed(2).split(".")[1] : "―";
}
function closeSheet(){ $("racerSheet").classList.add("hidden"); document.body.style.overflow=""; }
$("sheetClose").onclick = closeSheet;
$("racerSheet").addEventListener("click", ev=>{ if(ev.target.id==="racerSheet") closeSheet(); });

/* ---------- 起動 ---------- */
loadRacers();
buildForm(); buildFilters();
