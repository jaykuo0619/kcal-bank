// 熱量銀行 — 前端
// 資料來自 /data.json（由 Claude 更新後 git push）。預覽模式：若頁面先放了 window.__PREVIEW__，就直接用它。
// 銀行比喻：每日額度 = TDEE + 運動 − 目標存款；吃東西是消費；沒花完的熱量（TDEE + 運動 − 攝取）就是存款。

const PREVIEW = window.__PREVIEW__ || null;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
const fmt = (n) => (n == null || isNaN(n) ? "—" : Math.round(n).toLocaleString("zh-TW"));
const fmt1 = (n) => (n == null || isNaN(n) ? "—" : (Math.round(n * 10) / 10).toFixed(1));
const signed = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + fmt(Math.abs(n));
const sum = (a, k) => a.reduce((t, x) => t + (Number(x[k]) || 0), 0);
const WK = "日一二三四五六";
const MEAL_ORDER = ["早餐", "午餐", "點心", "晚餐", "飲料", "宵夜"];
const KCAL_PER_KG = 7700;

const taipei = (opt) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", ...opt }).format(new Date());
const todayTaipei = () => taipei({});
const addDays = (d, n) => new Date(new Date(d + "T12:00:00Z").getTime() + n * 86400000).toISOString().slice(0, 10);
const dow = (d) => new Date(d + "T12:00:00Z").getUTCDay();
const md = (d) => { const [, m, dd] = d.split("-"); return `${+m}/${+dd}`; };
const longDate = (d) => { const [y, m, dd] = d.split("-"); return `${y} 年 ${+m} 月 ${+dd} 日 週${WK[dow(d)]}`; };

let DATA = null;
const TODAY = todayTaipei();
let cur = TODAY;

// ---------- 計算 ----------
function latestBody(upTo) {
  return [...DATA.body].filter((b) => b.date <= upTo && b.kg != null).sort((a, b) => (a.date < b.date ? 1 : -1))[0] || null;
}
// 每日總消耗跟著量測滾動：用「前一天以前」最新一筆有基礎代謝的量測 × 活動係數，
// 所以新的量測從隔天開始生效；沒有量測時用 profile.tdee。
// 早上進食前量的可以在該筆加 effective（日期），從當天就生效。rm_est 是還沒拿到實測值時的估計。
function tdeeFor(d) {
  const P = DATA.profile;
  const b = [...DATA.body].filter((x) => (x.effective || addDays(x.date, 1)) <= d && (x.rm ?? x.rm_est) != null).sort((a, c) => (a.date + (a.time || "") < c.date + (c.time || "") ? 1 : -1))[0];
  return b ? Math.round((b.rm ?? b.rm_est) * (P.activity_factor || 1.2)) : P.tdee || null;
}
// 蓋牌日（data.json 的 skip 陣列）：這天當作不存在，不算赤字、不產生透支、不計入存摺與等級，
// 積欠直接跳過它接到下一個有記帳的日子。
const isSkip = (d) => (DATA.skip || []).includes(d);
const prevLive = (d) => { let y = addDays(d, -1), n = 0; while (isSkip(y) && n++ < 60) y = addDays(y, -1); return y; };
// 從 d 的前一個記帳日帶進來的積欠（那天沒有飲食紀錄就視為沒有積欠，鏈條中斷）。
let carryMemo = new Map(), carryFor = null;
function carryInto(d) {
  if (carryFor !== DATA) { carryFor = DATA; carryMemo = new Map(); }
  if (carryMemo.has(d)) return carryMemo.get(d);
  const P = DATA.profile, y = prevLive(d);
  const food = DATA.food.filter((x) => x.date === y);
  let v = 0;
  const yT = tdeeFor(y);
  if (yT && food.length) {
    const manual = sum((DATA.adjust || []).filter((x) => x.date === y), "kcal");
    const budget = yT - (P.target_deficit || 0) - manual - carryInto(y) + sum(DATA.exercise.filter((x) => x.date === y), "kcal");
    v = Math.max(0, Math.round(sum(food, "kcal") - budget));
  }
  carryMemo.set(d, v);
  return v;
}
function dayInfo(d) {
  const P = DATA.profile;
  const skip = isSkip(d);
  const food = skip ? [] : DATA.food.filter((x) => x.date === d);
  const ex = skip ? [] : DATA.exercise.filter((x) => x.date === d);
  const intake = sum(food, "kcal"), burn = sum(ex, "kcal");
  // 積欠：前一天收帳後超過額度的透支，全部從今天的額度扣掉，每天滾動。
  const owed = skip ? 0 : carryInto(d);
  const adj = (DATA.adjust || []).filter((x) => x.date === d).concat(owed ? [{ kcal: owed, note: `${md(prevLive(d))} 積欠 ${fmt(owed)}` }] : []);
  const adjK = sum(adj, "kcal");
  const tdee = skip ? null : tdeeFor(d);
  const base = tdee ? tdee - (P.target_deficit || 0) - adjK : null; // 不含運動的基本額度
  const budget = tdee ? base + burn : null;
  const saved = tdee ? tdee + burn - intake : null; // 當日存款（當天熱量赤字，不含積欠）
  const net = saved == null ? null : saved - adjK; // 含積欠的赤字
  const waterList = (DATA.water || []).filter((x) => x.date === d);
  return { d, skip, tdee, food, ex, adj, adjK, intake, burn, base, budget, saved, net, waterList, water: sum(waterList, "ml"), p: sum(food, "p"), f: sum(food, "f"), c: sum(food, "c") };
}
function targets(i) {
  const P = DATA.profile;
  const b = latestBody(TODAY);
  const protein = P.protein_goal_g || (b ? Math.round(b.kg * 1.6) : 100);
  const ref = i.budget || 2000;
  const fatMax = Math.round((ref * 0.3) / 9);
  const carbs = Math.max(Math.round((ref - protein * 4 - fatMax * 9) / 4), 0);
  return { protein, fatMax, carbs, water: P.water_goal_ml || 2000 };
}
const met = (x) => x.saved != null && x.saved >= (DATA.profile.target_deficit || 0) + (x.adjK || 0);

// ---------- 會員等級、經驗值、成就 ----------
// 每個已結算日的經驗值：存款每 10 kcal 得 1（單日最多算 800 kcal，不鼓勵過度節食）、
// 蛋白質達標 +20、有運動 +20、沒透支 +20、把前一天積欠還清 +30。
// 升卡是雙門檻：等級到了，而且最新一次 OMRON 量測也達到身體里程碑，兩者都滿足才換卡。
// 黑卡＝精實有肌肉：體脂 ≤ 15%、內臟脂肪 ≤ 7，而且骨骼肌量沒有低於起始值（不能靠掉肌肉換來）。
const TIERS = [
  [1, "綠卡", "green", null],
  [8, "金卡", "gold", { fat: 25, visceral: 10 }],
  [15, "白金卡", "plat", { fat: 20, visceral: 9 }],
  [22, "黑卡", "black", { fat: 15, visceral: 7, muscle: true }],
];
const lvStart = (n) => 50 * n * (n - 1); // 升到 Lv n 需要的累計經驗值（每級多 100，黑卡 Lv 22 約需半年以上）
// 某張卡的條件清單：[名稱, 目前, 目標, 是否達成]
function tierReqs(t, lv, xp) {
  const b = latestBody(TODAY) || {}, floor = DATA.profile.muscle_floor_kg, r = t[3] || {};
  const out = [[`等級 Lv ${t[0]}`, `Lv ${lv}（還差 ${fmt(Math.max(0, lvStart(t[0]) - xp))} 經驗值）`, lv >= t[0]]];
  if (r.fat != null) out.push([`體脂 ≤ ${r.fat}%`, b.fat != null ? `目前 ${fmt1(b.fat)}%` : "尚未量測", b.fat != null && b.fat <= r.fat]);
  if (r.visceral != null) out.push([`內臟脂肪 ≤ ${r.visceral}`, b.visceral != null ? `目前 ${fmt1(b.visceral)}` : "尚未量測", b.visceral != null && b.visceral <= r.visceral]);
  if (r.muscle && floor) out.push([`骨骼肌 ≥ ${fmt1(floor)} kg`, b.muscle_kg != null ? `目前 ${fmt1(b.muscle_kg)} kg` : "尚未量測", b.muscle_kg != null && b.muscle_kg >= floor]);
  return out;
}
function dayXp(x) {
  const goalP = DATA.profile.protein_goal_g || 140;
  const noOver = x.budget != null && x.intake <= x.budget;
  const parts = [];
  if (x.saved > 0) parts.push(["存款", Math.round(Math.min(x.saved, 800) / 10)]);
  if (x.p >= goalP) parts.push(["蛋白質達標", 20]);
  if (x.ex.length) parts.push(["運動", 20]);
  if (noOver) parts.push(["沒有透支", 20]);
  if (noOver && x.adjK > 0) parts.push(["還清積欠", 30]);
  return { parts, xp: sum(parts.map(([, v]) => ({ v })), "v"), noOver };
}
function closedDays() {
  const dates = [...new Set(DATA.food.map((x) => x.date))].filter((d) => d < TODAY && !isSkip(d)).sort();
  return dates.map(dayInfo).filter((x) => x.saved != null);
}
function progress() {
  const days = closedDays(), goalP = DATA.profile.protein_goal_g || 140;
  const xs = days.map((x) => ({ x, ...dayXp(x) }));
  const xp = sum(xs, "xp");
  let lv = 1; while (lvStart(lv + 1) <= xp) lv++;
  let tierIdx = 0; // 要一張一張升，前一張沒拿到不能跳級
  while (TIERS[tierIdx + 1] && tierReqs(TIERS[tierIdx + 1], lv, xp).every((q) => q[2])) tierIdx++;
  let streak = 0, best = 0; for (const { x } of xs) { streak = x.saved > 0 ? streak + 1 : 0; best = Math.max(best, streak); }
  const saved = sum(days, "saved"), burn = sum(days, "burn");
  const n = (f) => xs.filter(f).length;
  const ach = [
    ["開戶首存", "第一天有存款", n((a) => a.x.saved > 0), 1],
    ["三連存", "連續 3 天有赤字", best, 3],
    ["七連存", "連續 7 天有赤字", best, 7],
    ["無債一身輕", "把積欠在隔天還清", n((a) => a.noOver && a.x.adjK > 0), 1],
    ["量入為出", "累計 5 天沒有透支", n((a) => a.noOver), 5],
    ["蛋白質達人", `累計 5 天蛋白質 ≥ ${goalP} g`, n((a) => a.x.p >= goalP), 5],
    ["運動咖", "累計 7 天有運動", n((a) => a.x.ex.length > 0), 7],
    ["燃燒 3,000", "運動累計消耗 3,000 kcal", burn, 3000],
    ["半公斤", "累計存款 3,850 kcal", Math.max(saved, 0), 3850],
    ["一公斤", "累計存款 7,700 kcal", Math.max(saved, 0), 7700],
  ];
  // 信用評等：有沒有還清積欠（40）＋近 7 日有赤字的比例（30）＋近 7 日赤字達目標八成的比例（30）
  const last7 = xs.slice(-7), tgt = DATA.profile.target_deficit || 0;
  const debt = carryInto(TODAY);
  const defRate = last7.length ? last7.filter((a) => a.x.saved > 0).length / last7.length : 0;
  const hitRate = last7.length ? last7.filter((a) => a.x.saved >= tgt * 0.8).length / last7.length : 0;
  const score = last7.length ? Math.round(Math.max(0, 40 - debt / 10) + defRate * 30 + hitRate * 30) : null;
  const grade = score == null ? null : score >= 85 ? "AAA" : score >= 70 ? "AA" : score >= 55 ? "A" : "B";
  return { days, xs, xp, lv, tier: TIERS[tierIdx], nextTier: TIERS[tierIdx + 1] || null, ach, best, debt, defRate, hitRate, score, grade, last7n: last7.length };
}
function renderLevel(i, isToday) {
  const g = progress(), a = lvStart(g.lv), b = lvStart(g.lv + 1), pct = ((g.xp - a) / (b - a)) * 100;
  $("tierTag").textContent = g.tier[1];
  let up = "";
  try {
    // v2：等級規則改過，舊版記住的等級不拿來比
    const seen = +localStorage.getItem("kcalbank.lv2") || 0, seenT = localStorage.getItem("kcalbank.tier2");
    if (seen && g.lv > seen) up = `<p class="lvup">升級了！Lv ${seen} → Lv ${g.lv}</p>`;
    if (seenT && seenT !== g.tier[2] && TIERS.findIndex((t) => t[2] === seenT) < TIERS.indexOf(g.tier)) up = `<p class="lvup">恭喜升級${g.tier[1]}！</p>`;
    localStorage.setItem("kcalbank.lv2", String(g.lv)); localStorage.setItem("kcalbank.tier2", g.tier[2]);
  } catch {}
  const t = dayXp(i), goalP = DATA.profile.protein_goal_g || 140, tgt = DATA.profile.target_deficit || 0;
  const quests = [
    ["守住額度不透支", t.noOver && i.food.length > 0 && (isToday ? "hold" : true), 20, i.budget != null ? (i.intake <= i.budget ? `還剩 ${fmt(i.budget - i.intake)} kcal` : `透支 ${fmt(i.intake - i.budget)} kcal`) : ""],
    [`蛋白質 ${goalP} g`, i.p >= goalP, 20, `${fmt(i.p)} / ${goalP} g`],
    ["動一動", i.ex.length > 0, 20, i.ex.length ? `+${fmt(i.burn)} kcal` : "還沒有運動紀錄"],
    ...(i.adjK > 0 ? [["還清昨天積欠", t.noOver && i.food.length > 0 && (isToday ? "hold" : true), 30, `積欠 ${fmt(i.adjK)} kcal`]] : []),
    [`存到 ${fmt(tgt)} kcal`, i.saved != null && i.food.length > 0 && i.saved >= tgt && (isToday ? "hold" : true), Math.round(Math.min(Math.max(i.saved || 0, 0), 800) / 10), i.saved != null ? `目前 ${signed(i.saved)}` : ""],
  ];
  const done = g.ach.filter(([, , c, goal]) => c >= goal).length;
  $("levelBody").innerHTML = `${up}
    <div class="lv-head"><b class="lv-badge t-${g.tier[2]}">Lv ${g.lv}</b><div><p class="lv-xp">${fmt(g.xp)} <small>經驗值</small></p><p class="lv-next">再 ${fmt(b - g.xp)} 升 Lv ${g.lv + 1}</p></div></div>
    <div class="wtrack lv-track"><span style="width:${Math.max(pct, 2)}%"></span></div>
    <div class="tiers">${TIERS.map((x) => `<span class="${TIERS.indexOf(x) <= TIERS.indexOf(g.tier) ? "on" : ""}${x === g.tier ? " cur" : ""}"><i class="t-${x[2]}"></i>${x[1]}<small>Lv ${x[0]}</small></span>`).join("")}</div>
    ${g.nextTier ? `<h3 class="sub">下一張：${g.nextTier[1]} <small>等級和身體都達標才升卡</small></h3>
    <ul class="quests reqs">${tierReqs(g.nextTier, g.lv, g.xp).map(([n, now, ok]) => `<li class="${ok ? "ok" : ""}"><i aria-hidden="true">${ok ? "✓" : ""}</i><span>${n}<small>${now}</small></span><b></b></li>`).join("")}</ul>
    <p class="fine">身體條件看最新一次 OMRON 量測。${g.nextTier !== TIERS[TIERS.length - 1] ? "黑卡要體脂 ≤ 15%、內臟脂肪 ≤ 7，而且骨骼肌不能掉。" : ""}</p>` : `<p class="fine">已是最高卡別。</p>`}
    <h3 class="sub">${isToday ? "今日任務" : `${md(i.d)} 任務`}</h3>
    ${i.skip ? `<p class="fine">蓋牌日沒有任務，連續紀錄不會中斷。</p>` : ""}
    <ul class="quests">${(i.skip ? [] : quests).map(([n, ok, xp, note]) => `<li class="${ok === "hold" ? "hold" : ok ? "ok" : ""}"><i aria-hidden="true">${ok === true ? "✓" : ""}</i><span>${n}<small>${ok === "hold" ? "守住中 · " : ""}${note}</small></span><b>+${xp}</b></li>`).join("")}</ul>
    <p class="fine">${i.skip ? "" : isToday ? "午夜結算後入帳；存款每 10 kcal 得 1 經驗值，單日最多算 800 kcal。" : `這天共得 ${fmt(t.xp)} 經驗值。`}</p>
    <h3 class="sub">成就 <small>${done} / ${g.ach.length}</small></h3>
    <div class="ach">${g.ach.map(([n, d, c, goal]) => { const ok = c >= goal; return `<div class="${ok ? "ok" : ""}" title="${esc(d)}"><b>${ok ? "★ " : ""}${n}</b><small>${esc(d)}</small><div class="wtrack"><span style="width:${Math.min(c / goal, 1) * 100}%"></span></div><em>${ok ? "已達成" : `${fmt(c)} / ${fmt(goal)}`}</em></div>`; }).join("")}</div>`;
  return g;
}

// ---------- 渲染 ----------
function render() {
  const i = dayInfo(cur), P = DATA.profile, T = targets(i), isToday = cur === TODAY;

  const hr = +taipei({ hour: "2-digit", hour12: false }).slice(0, 2);
  $("hello").textContent = isToday ? `${hr < 5 ? "夜深了" : hr < 11 ? "早安" : hr < 14 ? "午安" : hr < 18 ? "下午好" : "晚安"}，Jay` : "歷史帳務";
  $("dateLbl").textContent = longDate(cur);
  $("nextDay").disabled = cur >= TODAY;
  $("todayBtn").disabled = isToday;

  // 側欄：近 7 日
  const end = addDays(cur, 3) > TODAY ? TODAY : addDays(cur, 3);
  $("week").innerHTML = Array.from({ length: 7 }, (_, k) => {
    const d = addDays(end, k - 6), di = dayInfo(d);
    const r = Math.min(di.intake / (di.budget || 2000), 1), over = di.budget && di.intake > di.budget;
    return `<button type="button" class="day" data-d="${d}" ${d === cur ? 'aria-current="date"' : ""}>
      <b>${md(d)}</b><small>${d === TODAY ? "今天" : "週" + WK[dow(d)]}</small><span class="kc">${di.skip ? "蓋牌" : di.intake ? fmt(di.intake) : "—"}</span>
      <span class="mini"><span class="${over ? "over" : ""}" style="width:${r * 100}%"></span></span></button>`;
  }).join("");

  // 金融卡
  const left = i.budget != null ? i.budget - i.intake : null;
  const overdrawn = left != null && left < 0;
  const G = renderLevel(i, isToday);
  $("bankcard").className = `bankcard t-${G.tier[2]}${overdrawn ? " od" : ""}`;
  $("bankcard").innerHTML = `
    <span class="glare" aria-hidden="true"></span>
    <div class="bc-top"><span>KCAL BANK</span><span class="bc-tier">${G.tier[1]} · Lv ${G.lv}</span></div>
    <span class="chip" aria-hidden="true"></span>
    <p class="bc-lbl">${i.skip ? "蓋牌日 · 不列入計算" : left == null ? "今日已消費" : overdrawn ? "已透支" : isToday ? "今日可用餘額" : "當日結餘"}</p>
    <p class="bc-num">${i.skip ? "—" : fmt(left == null ? i.intake : Math.abs(left))}<small>${i.skip ? "" : " kcal"}</small></p>
    <div class="bc-bot"><div>戶名<b>JAY</b></div><div>每日額度<b>${i.skip ? "—" : i.budget ? fmt(i.budget) : "未設定"}</b></div><div>帳務日<b>${md(cur)}</b></div></div>`;

  // 今日收支
  $("acctNote").textContent = i.skip ? "蓋牌日：這天不記帳，當作不存在。積欠和連續紀錄都直接接到下一個記帳日。" : i.tdee ? `額度 = 總消耗 ${fmt(i.tdee)} − 目標存款 ${fmt(P.target_deficit)}${i.adjK ? ` − 積欠 ${fmt(i.adjK)}` : ""}${i.burn ? ` ＋ 運動 ${fmt(i.burn)}` : ""}` : "";
  const nextOwe = i.budget != null && i.food.length ? Math.max(0, Math.round(i.intake - i.budget)) : 0;
  const rows = [
    ["", "已消費", fmt(i.intake), `${i.food.length} 筆`],
    ["in", "運動入帳", i.burn ? "+" + fmt(i.burn) : "0", `${i.ex.length} 筆`],
    [overdrawn ? "bad" : "", overdrawn ? "透支" : "可用餘額", left == null ? "—" : fmt(Math.abs(left)), i.budget ? `額度 ${fmt(i.budget)}` : "未設定額度"],
    [i.saved != null && i.saved < 0 ? "bad" : "in", isToday ? "當日赤字（目前）" : "當日赤字", i.saved == null ? "—" : signed(i.saved), i.saved == null ? "" : met(i) ? (isToday ? `目標 ${fmt(P.target_deficit + i.adjK)}，守住就達標` : `達標（目標 ${fmt(P.target_deficit + i.adjK)}）`) : `未達目標 ${fmt(P.target_deficit + i.adjK)}`],
    [i.net != null && i.net < (P.target_deficit || 0) ? "bad" : "in", "含積欠的赤字", i.net == null ? "—" : signed(i.net), i.net == null ? "" : i.adjK ? `當日 ${signed(i.saved)} − 積欠 ${fmt(i.adjK)}` : "沒有積欠"],
    [nextOwe ? "bad" : "in", isToday ? "明天要還" : "轉入隔天", i.budget == null ? "—" : fmt(nextOwe), nextOwe ? "超過額度的部分，從隔天額度扣" : "沒有透支"],
  ];
  $("acctRows").innerHTML = (i.skip ? [["", "蓋牌日", "—", "不列入計算"]] : rows).map(([c, k, v, s]) => `<div class="${c}"><dt>${k}</dt><dd>${v}<small>${s}</small></dd></div>`).join("");
  $("tdeeHint").hidden = !!i.tdee || i.skip;

  const maintain = i.tdee ? i.tdee + i.burn : null;
  const scale = Math.max(i.intake, maintain || 0, 2000) * 1.04;
  const meals = MEAL_ORDER.map((m) => [m, sum(i.food.filter((x) => x.meal === m), "kcal")]).filter(([, k]) => k > 0);
  const otherK = sum(i.food.filter((x) => !MEAL_ORDER.includes(x.meal)), "kcal");
  if (otherK) meals.push(["其他", otherK]);
  const mark = (v, label, cls) => (v ? `<div class="mark ${cls}" style="left:${(v / scale) * 100}%"><span>${label} ${fmt(v)}</span></div>` : "");
  $("budgetBar").className = "budget" + (overdrawn ? " over" : "");
  $("budgetBar").hidden = i.skip;
  $("budgetBar").innerHTML = `<div class="rail">${meals.map(([m, k]) => `<div class="seg" style="width:calc(${(k / scale) * 100}% - 2px)" title="${esc(m)} ${fmt(k)} kcal">${k / scale > 0.1 ? `${esc(m)} ${fmt(k)}` : ""}</div>`).join("")}</div>
    ${mark(i.budget, "額度", "")}${mark(maintain, "收支平衡", "tdee" + (maintain / scale > 0.88 ? " end" : ""))}<div class="scale"></div>`;

  renderLedger(i);
  renderAdvice(i, T, isToday, left);
  renderMacro(i, T);
  renderSavings(i, isToday);
  renderTrend();
  renderWeight();
  renderBody();
}

function renderLedger(i) {
  let bal = i.base;
  const tr = (tag, cls, item, meta, amt) => {
    if (bal != null) bal += amt;
    return `<tr><td><span class="tag ${cls}">${esc(tag)}</span></td><td><div class="it">${esc(item)}</div>${meta ? `<div class="meta">${meta}</div>` : ""}</td>
      <td class="r"><span class="amt ${amt > 0 ? "in" : ""}">${signed(amt)}</span></td><td class="r"><span class="bal ${bal != null && bal < 0 ? "neg" : ""}">${bal == null ? "—" : fmt(bal)}</span></td></tr>`;
  };
  let html = "";
  if (i.base != null) html += `<tr><td><span class="tag in">入帳</span></td><td><div class="it">今日基本額度</div><div class="meta">每日總消耗 ${fmt(i.tdee)} − 目標存款 ${fmt(DATA.profile.target_deficit)}${i.adjK ? ` − 前一天積欠 ${fmt(i.adjK)}（${i.adj.map((x) => esc(x.note || "")).join("、")}）` : ""}</div></td>
    <td class="r"><span class="amt in">+${fmt(i.base)}</span></td><td class="r"><span class="bal">${fmt(i.base)}</span></td></tr>`;
  const ordered = [...MEAL_ORDER.flatMap((m) => i.food.filter((x) => x.meal === m)), ...i.food.filter((x) => !MEAL_ORDER.includes(x.meal))];
  // 運動排在最前面入帳，再依餐別列出消費
  html += i.ex.map((x) => tr("運動", "in", x.item, x.min ? `${fmt(x.min)} 分鐘` : "", Number(x.kcal) || 0)).join("");
  // 每一餐先列小計（整餐的熱量與三大營養素），再列各品項
  const groups = [...MEAL_ORDER, "其他"].map((m) => [m, ordered.filter((x) => (MEAL_ORDER.includes(x.meal) ? x.meal : "其他") === m)]).filter(([, a]) => a.length);
  for (const [m, a] of groups) {
    html += `<tr class="grp"><td colspan="4"><b>${esc(m)}</b><span>小計 ${fmt(sum(a, "kcal"))} kcal · 蛋白質 ${fmt1(sum(a, "p"))} · 脂肪 ${fmt1(sum(a, "f"))} · 碳水 ${fmt1(sum(a, "c"))} g</span></td></tr>`;
    html += a.map((x) => tr(x.meal, "", x.item, x.p != null ? `蛋白質 ${fmt1(x.p)} · 脂肪 ${fmt1(x.f)} · 碳水 ${fmt1(x.c)} g` : "", -(Number(x.kcal) || 0))).join("");
  }
  $("ledgerSum").textContent = `消費 ${i.food.length} 筆 · 入帳 ${i.ex.length + (i.base != null ? 1 : 0)} 筆`;
  $("ledgerBody").innerHTML = html
    ? `<table class="ledger"><thead><tr><th>類別</th><th>摘要</th><th class="r">金額 kcal</th><th class="r">餘額</th></tr></thead><tbody>${html}</tbody></table>`
    : `<p class="empty">${i.skip ? "蓋牌日，不列入計算。" : "這天沒有交易紀錄。"}</p>`;
}

function renderAdvice(i, T, isToday, left) {
  const out = [];
  const pLeft = Math.round(T.protein - i.p);
  if (i.skip) out.push(["note", "蓋牌日：這天不記帳、不算赤字也不算透支。你說有自己調整飲食，我相信你，明天回來繼續存。"]);
  else if (!i.food.length) out.push(["note", isToday ? "今天還沒有消費紀錄。第一餐先顧蛋白質（蛋、豆漿、雞胸、優格），比較不容易餓。" : "這天沒有飲食紀錄。"]);
  else {
    if (left != null) {
      if (left < 0) out.push(["warn", `已透支 ${fmt(-left)} kcal。${isToday ? "接下來以蔬菜、清湯和無糖飲料為主；明天回到額度內就好，不需要靠少吃來補償。" : "偶爾一天沒關係，看的是整週平均。"}`]);
      else if (isToday) out.push(["ok", `還有 ${fmt(left)} kcal 可以用${pLeft > 0 ? `，蛋白質還差 ${pLeft} g` : ""}。`]);
    }
    if (pLeft <= 0) out.push(["ok", `蛋白質 ${fmt(i.p)} g 已達標，減脂期間有助於保住肌肉。`]);
    else if (isToday && left > 0 && pLeft >= 15) out.push(["note", (pLeft * 4) / left > 0.3
      ? "剩下的額度要優先留給蛋白質：主菜選雞胸、魚、蝦、豆腐或蛋白，飯量減半。"
      : "下一餐放一份手掌大的瘦肉、魚或豆腐（約 25–30 g 蛋白質）就能補上。"]);
    else if (!isToday) out.push(["warn", `蛋白質只吃到目標的 ${Math.round((i.p / T.protein) * 100)}%（${fmt(i.p)}／${T.protein} g），赤字期間蛋白質不足容易掉肌肉。`]);
    if (i.f > T.fatMax) out.push(["warn", `脂肪 ${fmt(i.f)} g，已超過建議上限 ${T.fatMax} g（額度的 30%）。${isToday ? "接下來避開油炸、肥肉和濃醬。" : ""}`]);
    if (!isToday && i.intake < 1200) out.push(["warn", "這天吃不到 1,200 kcal。存太兇容易掉肌肉、隔天暴食，穩定每天存 500 比較走得遠。"]);
  }
  if (!DATA.profile.tdee) out.push(["note", "設定每日總消耗（TDEE）後，才算得出額度和存款。"]);
  const ic = { ok: "✓", note: "i", warn: "!" };
  $("adviceList").innerHTML = out.slice(0, 5).map(([c, t]) => `<li class="${c}"><i aria-hidden="true">${ic[c]}</i><span>${t}</span></li>`).join("");
}

function renderMacro(i, T) {
  const kc = [i.p * 4, i.f * 9, i.c * 4], tot = kc[0] + kc[1] + kc[2];
  $("macroSum").textContent = tot ? "熱量花在哪裡" : "";
  if (!tot) { $("macro").innerHTML = `<p class="empty">還沒有營養素資料。</p>`; return; }
  const cols = ["var(--blue)", "var(--orange)", "var(--purple)"];
  const rows = [
    ["蛋白質", "至少", i.p, T.protein, i.p >= T.protein ? ["good", "已達標"] : ["", `還差 ${fmt(T.protein - i.p)} g`]],
    ["脂肪", "上限", i.f, T.fatMax, i.f > T.fatMax ? ["bad", `超過 ${fmt(i.f - T.fatMax)} g`] : ["", `還能吃 ${fmt(T.fatMax - i.f)} g`]],
    ["碳水", "約", i.c, T.carbs, i.c > T.carbs * 1.1 ? ["bad", `超過 ${fmt(i.c - T.carbs)} g`] : ["", `還能吃 ${fmt(Math.max(T.carbs - i.c, 0))} g`]],
  ];
  $("macro").innerHTML = `<div class="mbar" role="img" aria-label="三大營養素熱量比例">${kc.map((k, j) => (k ? `<i style="width:${(k / tot) * 100}%;background:${cols[j]}"></i>` : "")).join("")}</div>
    <div class="mrows">${rows.map(([n, q, g, t, [sc, st]], j) => `<div class="mrow"><i style="background:${cols[j]}"></i>
      <span class="n">${n} <small>${Math.round((kc[j] / tot) * 100)}%</small></span><span class="v"><b>${fmt1(g)}</b> <small>／ ${q} ${t} g</small></span>
      <div class="track"><span style="width:${Math.min(g / (t || 1), 1) * 100}%;background:${cols[j]}"></span></div><span class="st ${sc}">${st}</span></div>`).join("")}</div>`;
}

function renderSavings(i, isToday) {
  const dates = [...new Set([...DATA.food, ...DATA.exercise].map((x) => x.date))].filter((d) => d <= cur && d < TODAY && !isSkip(d)).sort();
  const closed = dates.map(dayInfo).filter((x) => x.saved != null);
  const total = sum(closed, "saved");
  const hits = closed.filter(met).length;
  const g = progress();
  $("rating").textContent = g.grade == null ? "新開戶" : `信用評等 ${g.grade}`;
  const why = g.grade == null ? "" : `<p class="fine">信用評等 ${g.grade}（${g.score} 分）：${g.debt ? `還有積欠 ${fmt(g.debt)} kcal` : "沒有積欠"}，近 ${g.last7n} 日有 ${Math.round(g.defRate * g.last7n)} 天赤字、${Math.round(g.hitRate * g.last7n)} 天達目標八成。還清積欠評等就會回升。</p>`;
  const inKg = Math.max(total, 0) % KCAL_PER_KG, toNext = KCAL_PER_KG - inKg;
  const pending = isToday && i.saved != null && i.food.length ? `今日進行中 ${signed(i.saved)}，午夜結算後入帳。` : "";
  $("sideSave").innerHTML = `<small>存款餘額</small><b>${fmt(total)} <span>kcal</span></b><small>${isToday && i.saved != null && i.food.length ? `今日進行中 ${signed(i.saved)}` : `約 ${(total / KCAL_PER_KG).toFixed(2)} kg 體脂肪`}</small>`;
  $("savingsBody").innerHTML = `<p class="sv-big">${fmt(total)} <small>kcal 累計存款</small></p>
    <p class="sv-sub">${closed.length ? `約等於 ${(total / KCAL_PER_KG).toFixed(2)} kg 體脂肪。` : "第一筆存款會在今天結算後入帳。"}${pending}</p>
    <div class="wtrack"><span style="width:${(inKg / KCAL_PER_KG) * 100}%;background:linear-gradient(90deg,var(--em-2),var(--em))"></span></div>
    <p class="fine" style="margin-top:6px">距離下一個 1 kg 體脂肪（${fmt(KCAL_PER_KG)} kcal）還差 ${fmt(toNext)}</p>
    <div class="sv-grid"><div><b>${closed.length}</b><span>已結算天數</span></div><div><b>${closed.length ? `${hits}/${closed.length}` : "—"}</b><span>達標天數</span></div><div><b>${closed.length ? fmt(total / closed.length) : "—"}</b><span>平均日存</span></div></div>${why}`;
}

// ---------- 圖表 ----------
const tip = $("tip");
function showTip(e, html) {
  tip.innerHTML = html; tip.hidden = false;
  tip.style.left = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8) + "px";
  tip.style.top = Math.max(e.clientY - tip.offsetHeight - 12, 8) + "px";
}
const hideTip = () => (tip.hidden = true);
function niceMax(v) {
  const p = Math.pow(10, Math.floor(Math.log10(v))), m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 4 ? 4 : m <= 5 ? 5 : 10) * p;
}

function renderTrend() {
  const days = Array.from({ length: 14 }, (_, k) => dayInfo(addDays(cur, k - 13)));
  const W = 560, H = 220, L = 40, R = 8, T = 10, B = 26;
  const mx = niceMax(Math.max(...days.map((x) => Math.max(x.intake, x.budget || 0)), 1000));
  const y = (v) => T + (H - T - B) * (1 - v / mx);
  const bw = (W - L - R) / days.length;
  let s = [0, 0.25, 0.5, 0.75, 1].map((q) => { const t = mx * q; return `<line class="gridl" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${fmt(t)}</text>`; }).join("");
  days.forEach((x, k) => {
    const cx = L + bw * k + bw / 2, w = Math.min(bw * 0.56, 22);
    if (x.intake > 0) {
      const top = y(x.intake), h = y(0) - top, r = Math.min(4, h);
      s += `<path class="bar${x.budget && x.intake > x.budget ? " over" : ""}${x.d === cur ? "" : " dim"}" d="M${cx - w / 2},${y(0)} V${top + r} q0,-${r} ${r},-${r} H${cx + w / 2 - r} q${r},0 ${r},${r} V${y(0)} Z"/>`;
    }
    if (x.budget) s += `<line class="budget-l" x1="${cx - w / 2 - 3}" x2="${cx + w / 2 + 3}" y1="${y(x.budget)}" y2="${y(x.budget)}"/>`;
    if (k % 2 === 1) s += `<text x="${cx}" y="${H - 8}" text-anchor="middle" ${x.d === cur ? 'style="fill:var(--ink);font-weight:600"' : ""}>${md(x.d)}</text>`;
    s += `<rect class="hit" x="${L + bw * k}" y="${T}" width="${bw}" height="${H - T - B}" data-k="${k}"/>`;
  });
  $("trendChart").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="近 14 日每日消費熱量">${s}</svg>`;
  const rec = days.filter((x) => x.intake);
  $("trendSum").textContent = rec.length ? `日均消費 ${fmt(sum(rec, "intake") / rec.length)} kcal` : "";
  $("trendCap").innerHTML = `<span style="--c:var(--em-2)">額度內</span><span style="--c:var(--red)">透支</span>` + (DATA.profile.tdee ? `<span class="ln" style="--c:var(--ink)">當日額度</span>` : "");
  $("trendChart").querySelectorAll(".hit").forEach((el) => {
    const x = days[+el.dataset.k];
    el.addEventListener("mousemove", (e) => showTip(e, `<b>${md(x.d)} 週${WK[dow(x.d)]}</b><br>消費 <b>${fmt(x.intake)}</b> kcal${x.budget ? `<br>額度 <b>${fmt(x.budget)}</b><br>存款 <b>${signed(x.saved)}</b>` : ""}${x.burn ? `<br>運動入帳 +${fmt(x.burn)}` : ""}`));
    el.addEventListener("mouseleave", hideTip);
    el.addEventListener("click", () => { if (x.d <= TODAY) { cur = x.d; render(); } });
  });
}

function renderWeight() {
  const pts = [...DATA.body].filter((b) => b.kg != null && b.date <= cur).sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-60);
  const goal = DATA.profile.goal_weight_kg;
  if (pts.length < 2) {
    $("weightChart").innerHTML = `<p class="empty">${pts.length ? `目前只有一筆：${fmt1(pts[0].kg)} kg（${md(pts[0].date)}）。<br>` : ""}量兩次以上體重後會畫出走勢。<br>建議每天早上起床、上完廁所後量，看週平均。</p>`;
    $("weightSum").textContent = "";
    return;
  }
  const W = 560, H = 220, L = 40, R = 14, T = 14, B = 26;
  const t0 = new Date(pts[0].date).getTime(), t1 = new Date(pts.at(-1).date).getTime();
  const vals = pts.map((p) => p.kg).concat(goal ? [goal] : []);
  const lo = Math.floor(Math.min(...vals) - 0.5), hi = Math.ceil(Math.max(...vals) + 0.5);
  const x = (d) => L + (W - L - R) * ((new Date(d).getTime() - t0) / Math.max(t1 - t0, 1));
  const y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const step = Math.max(1, Math.ceil((hi - lo) / 4));
  let s = `<defs><linearGradient id="wgrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--blue)" stop-opacity=".22"/><stop offset="1" stop-color="var(--blue)" stop-opacity="0"/></linearGradient></defs>`;
  for (let v = lo; v <= hi; v += step) s += `<line class="gridl" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  if (goal) s += `<line x1="${L}" x2="${W - R}" y1="${y(goal)}" y2="${y(goal)}" stroke="var(--em)" stroke-width="1.5" stroke-dasharray="5 4"/><text x="${W - R}" y="${y(goal) - 6}" text-anchor="end" style="fill:var(--em)">目標 ${goal} kg</text>`;
  const line = pts.map((p, k) => `${k ? "L" : "M"}${x(p.date)},${y(p.kg)}`).join(" ");
  const lp = pts.at(-1);
  s += `<path class="area" d="${line} L${x(lp.date)},${y(lo)} L${x(pts[0].date)},${y(lo)} Z"/><path class="line" d="${line}"/>
    <text x="${x(pts[0].date)}" y="${H - 8}">${md(pts[0].date)}</text><text x="${x(lp.date)}" y="${H - 8}" text-anchor="end">${md(lp.date)}</text>
    <circle class="dot" cx="${x(lp.date)}" cy="${y(lp.kg)}" r="5"/><text x="${x(lp.date) - 8}" y="${y(lp.kg) - 10}" text-anchor="end" style="fill:var(--ink);font-weight:600">${fmt1(lp.kg)}</text>
    <line class="cross" id="wx" y1="${T}" y2="${H - B}" visibility="hidden"/><circle class="dot" id="wdot" r="5" visibility="hidden"/>
    <rect class="hit" id="whit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}"/>`;
  $("weightChart").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="體重走勢">${s}</svg>`;
  const dlt = lp.kg - pts[0].kg;
  $("weightSum").textContent = `${md(pts[0].date)} 起 ${dlt > 0 ? "+" : dlt < 0 ? "−" : ""}${fmt1(Math.abs(dlt))} kg`;
  const svg = $("weightChart").querySelector("svg"), cx = $("wx"), dot = $("wdot");
  $("whit").addEventListener("mousemove", (e) => {
    const r = svg.getBoundingClientRect(), mxp = ((e.clientX - r.left) / r.width) * W;
    const p = pts.reduce((a, b) => (Math.abs(x(b.date) - mxp) < Math.abs(x(a.date) - mxp) ? b : a));
    cx.setAttribute("x1", x(p.date)); cx.setAttribute("x2", x(p.date)); cx.setAttribute("visibility", "visible");
    dot.setAttribute("cx", x(p.date)); dot.setAttribute("cy", y(p.kg)); dot.setAttribute("visibility", "visible");
    showTip(e, `<b>${md(p.date)} 週${WK[dow(p.date)]}</b><br>體重 <b>${fmt1(p.kg)}</b> kg${p.fat != null ? `<br>體脂 <b>${fmt1(p.fat)}</b>%` : ""}`);
  });
  $("whit").addEventListener("mouseleave", () => { hideTip(); cx.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); });
}

function renderBody() {
  const b = [...DATA.body].filter((x) => x.date <= cur).sort((a, c) => (a.date < c.date ? 1 : -1));
  const now = b[0], prev = b[1];
  if (!now) { $("bodyBody").innerHTML = `<p class="empty">還沒有 OMRON 量測資料。<br>把量測畫面拍照傳給 Claude 就會記錄。</p>`; $("bodyDate").textContent = ""; return; }
  $("bodyDate").textContent = `${md(now.date)} 量測`;
  // 第四欄：數字下降是否為好事
  const M = [["體重", "kg", "kg", true], ["體脂肪率", "fat", "%", true], ["皮下脂肪率", "subq", "%", true], ["骨骼肌率", "muscle", "%", false], ["內臟脂肪", "visceral", "級", true], ["基礎代謝", "rm", "kcal", false], ["體年齡", "age", "歲", true], ["BMI", "bmi", "", true]];
  $("bodyBody").innerHTML = `<div class="bgrid">${M.filter(([, k]) => now[k] != null).map(([n, k, u, lowerBetter]) => {
    let dl = "";
    if (prev && prev[k] != null) {
      const dv = now[k] - prev[k];
      if (Math.abs(dv) >= 0.05) dl = `<span class="d ${(dv < 0) === lowerBetter ? "good" : "bad"}">${dv > 0 ? "▲" : "▼"}${k === "rm" ? fmt(Math.abs(dv)) : fmt1(Math.abs(dv))}</span>`;
    }
    return `<div class="bm"><small>${n}</small><b>${k === "rm" ? fmt(now[k]) : fmt1(now[k])} <small>${u}</small></b>${dl}</div>`;
  }).join("")}</div>`;
}

// ---------- 事件 ----------
$("prevDay").addEventListener("click", () => { cur = addDays(cur, -1); render(); });
$("nextDay").addEventListener("click", () => { if (cur < TODAY) { cur = addDays(cur, 1); render(); } });
$("todayBtn").addEventListener("click", () => { cur = TODAY; render(); });
$("week").addEventListener("click", (e) => { const b = e.target.closest(".day"); if (b) { cur = b.dataset.d; render(); } });
addEventListener("resize", hideTip);

// ---------- 啟動 ----------
// ---------- 卡片 3D 傾斜 ----------
// 滑鼠移動／手指拖曳會讓卡片朝該方向傾斜並帶反光；手機有陀螺儀時跟著手機角度動。
// iOS 的陀螺儀要使用者點一下才能要求權限，沒給權限就只用觸控。
function initCardTilt() {
  const card = $("bankcard"), MAX = 14;
  if (!card) return;
  let touching = false, base = null;
  const set = (nx, ny) => { // nx, ny：-1 到 1
    nx = Math.max(-1, Math.min(1, nx)); ny = Math.max(-1, Math.min(1, ny));
    card.style.setProperty("--ry", (nx * MAX).toFixed(2) + "deg");
    card.style.setProperty("--rx", (-ny * MAX).toFixed(2) + "deg");
    card.style.setProperty("--gx", ((nx + 1) * 50).toFixed(1) + "%");
    card.style.setProperty("--gy", ((ny + 1) * 50).toFixed(1) + "%");
    card.style.setProperty("--ga", (0.25 + 0.55 * Math.min(1, Math.hypot(nx, ny))).toFixed(2));
  };
  const fromPointer = (e) => { const r = card.getBoundingClientRect(); set(((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1); };
  const rest = () => { touching = false; card.classList.remove("live"); if (!base) set(0, 0); card.style.setProperty("--ga", "0"); };
  card.addEventListener("pointerenter", (e) => { touching = true; card.classList.add("live"); fromPointer(e); });
  card.addEventListener("pointerdown", (e) => { touching = true; card.classList.add("live"); fromPointer(e); });
  card.addEventListener("pointermove", (e) => { if (touching) fromPointer(e); });
  for (const ev of ["pointerleave", "pointerup", "pointercancel"]) card.addEventListener(ev, rest);

  const onTilt = (e) => {
    if (touching || e.beta == null || e.gamma == null) return;
    if (!base) base = { b: e.beta, g: e.gamma };
    base.b += (e.beta - base.b) * 0.02; base.g += (e.gamma - base.g) * 0.02; // 慢慢回正，換姿勢也不會卡在歪的
    card.classList.add("gyro");
    set((e.gamma - base.g) / 22, (e.beta - base.b) / 22);
  };
  const D = window.DeviceOrientationEvent;
  if (!D) return;
  if (typeof D.requestPermission === "function") {
    card.addEventListener("click", () => { if (!base) D.requestPermission().then((r) => { if (r === "granted") addEventListener("deviceorientation", onTilt); }).catch(() => {}); });
  } else addEventListener("deviceorientation", onTilt);
}

async function boot() {
  initCardTilt();
  if (PREVIEW) {
    DATA = PREVIEW;
    document.querySelector(".logout").hidden = true;
    window.__setData = (d) => { DATA = d; render(); };
    render();
    return;
  }
  const r = await fetch("/data.json", { cache: "no-store" });
  if (r.status === 401) { location.href = "/login"; return; }
  DATA = await r.json();
  const lm = r.headers.get("Last-Modified");
  if (lm) $("updated").textContent = "· 最後更新 " + new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(lm));
  render();
}
boot();
