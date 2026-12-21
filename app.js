(function () {
  "use strict";

  const QUESTIONS = window.QUESTIONS || [];
  const CHAPTERS = window.CHAPTERS || [];
  const byId = Object.fromEntries(QUESTIONS.map(q => [q.id, q]));
  const LETTERS = ["A", "B", "C", "D", "E", "F"];
  const TYPE_NAME = { single: "单选题", multi: "多选题", judge: "判断题" };
  const MODE_NAME = {
    order: "顺序练习", random: "随机练习", quick: "随机 10 题", chapter: "章节练习",
    pic: "图片题专项", wrong: "错题重练", fav: "收藏练习", exam: "模拟考试"
  };
  const STORAGE_KEY = "kms3_yicuo_v2";
  const EXAM_TOTAL = 50;
  const EXAM_TIME = 45 * 60;
  const EXAM_PASS = 90;

  /* ---------- 工具 ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const pad = n => String(n).padStart(2, "0");
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const todayStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const shuffle = arr => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const eqSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
  const fmtTime = sec => { sec = Math.max(0, sec); return `${pad(Math.floor(sec / 60))}:${pad(sec % 60)}`; };
  const fmtDate = ts => { const d = new Date(ts); return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const optList = q => q.type === "judge" ? ["正确", "错误"] : (q.options || []);
  const answerText = (q, picks) => {
    if (!picks || !picks.length) return "未作答";
    return picks.slice().sort((a, b) => a - b).map(i => q.type === "judge" ? (i === 0 ? "正确" : "错误") : LETTERS[i]).join("、");
  };
  const loadedImages = new Set();
  const failedImages = new Set();
  const imgHtml = (q, cls, eager) => {
    if (!q.img) return "";
    const stateCls = loadedImages.has(q.img) ? " is-loaded" : (failedImages.has(q.img) ? " is-error" : "");
    return `<div class="q-figure${cls ? " " + cls : ""}${stateCls}" data-action="zoom-img" data-src="${esc(q.img)}">
        <img src="${esc(q.img)}" alt="题目配图" loading="${eager ? "eager" : "lazy"}"${eager ? ' fetchpriority="high"' : ""} decoding="async" draggable="false">
        <span class="fig-state" aria-hidden="true"></span>
      </div>`;
  };
  function syncFigures() {
    document.querySelectorAll(".q-figure img").forEach(img => {
      if (!img.complete || !img.naturalWidth) return;
      const fig = img.closest(".q-figure");
      if (!fig) return;
      const key = fig.dataset.src;
      if (key) { loadedImages.add(key); failedImages.delete(key); }
      fig.classList.remove("is-error"); fig.classList.add("is-loaded");
    });
  }
  function retryFigure(fig) {
    const img = fig && fig.querySelector("img");
    if (!img) return;
    const base = fig.dataset.src || img.getAttribute("src") || "";
    if (!base) return;
    loadedImages.delete(base);
    failedImages.delete(base);
    fig.classList.remove("is-error", "is-loaded");
    img.loading = "eager";
    img.src = base + (base.includes("?") ? "&" : "?") + "retry=" + Date.now();
  }
  document.addEventListener("load", e => {
    if (!e.target || e.target.tagName !== "IMG") return;
    const fig = e.target.closest(".q-figure");
    if (fig) {
      const key = fig.dataset.src;
      if (key) { loadedImages.add(key); failedImages.delete(key); }
      fig.classList.remove("is-error"); fig.classList.add("is-loaded");
    }
  }, true);
  document.addEventListener("error", e => {
    if (!e.target || e.target.tagName !== "IMG") return;
    const fig = e.target.closest(".q-figure");
    if (fig) {
      const key = fig.dataset.src;
      if (key) { loadedImages.delete(key); failedImages.add(key); }
      fig.classList.remove("is-loaded"); fig.classList.add("is-error");
    }
  }, true);

  /* ---------- 本地存储 ---------- */
  function defaultState() {
    return { stats: { total: 0, correct: 0, days: {} }, wrong: {}, fav: [], exams: [], orderNextId: null };
  }
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const s = JSON.parse(raw) || {};
      const wrong = {};
      if (s.wrong && typeof s.wrong === "object") {
        Object.keys(s.wrong).forEach(id => { if (byId[id]) wrong[id] = s.wrong[id]; });
      }
      return {
        stats: { total: s.stats && s.stats.total || 0, correct: s.stats && s.stats.correct || 0, days: (s.stats && s.stats.days) || {} },
        wrong,
        fav: Array.isArray(s.fav) ? s.fav.filter(id => byId[id]) : [],
        exams: Array.isArray(s.exams) ? s.exams : [],
        orderNextId: typeof s.orderNextId === "string" && byId[s.orderNextId] ? s.orderNextId : null
      };
    } catch (e) {
      return defaultState();
    }
  }
  let state = loadState();
  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* 隐私模式等 */ }
  }
  function orderResumeIndex() {
    if (!state.orderNextId) return 0;
    const idx = QUESTIONS.findIndex(q => q.id === state.orderNextId);
    return idx >= 0 ? idx : 0;
  }

  function calcStreak() {
    let streak = 0;
    const d = new Date();
    if (!state.stats.days[todayStr(d)]) d.setDate(d.getDate() - 1);
    for (;;) {
      const rec = state.stats.days[todayStr(d)];
      if (rec && rec.answered > 0) { streak++; d.setDate(d.getDate() - 1); } else break;
    }
    return streak;
  }

  /* ---------- 运行时状态 ---------- */
  let view = { name: "home" };
  let session = null;
  let modal = null;
  let detailId = null;
  let toastTimer = null;

  /* ---------- 速记卡 ---------- */
  const CHEATS = [
    { icon: "🌫️", title: "低能见度口诀", formula: "2-6-1 · 1-4-5 · 5-2-离", items: [
      "<b>能见度&lt;200m</b>：车速≤<span class='hl'>60</span>，车距≥<span class='hl'>100</span>米",
      "<b>能见度&lt;100m</b>：车速≤<span class='hl'>40</span>，车距≥<span class='hl'>50</span>米，开双闪",
      "<b>能见度&lt;50m</b>：车速≤<span class='hl'>20</span>，从最近出口尽快驶离",
      "灯光：雾灯 + 近光灯 + 示廓灯 + 前后位灯"
    ] },
    { icon: "🛣️", title: "高速故障三步", items: [
      "开危险报警闪光灯，夜间加开示廓灯、后位灯",
      "车后 <b>150 米</b>外放置警告标志",
      "人员撤到<b>护栏外</b>，迅速报警",
      "故障车只能由清障车拖曳，同行车不能牵引"
    ] },
    { icon: "💥", title: "爆胎处置", items: [
      "双手<b>紧握转向盘</b>，稳住方向",
      "<b>轻踏</b>制动踏板缓慢减速，禁急刹",
      "开双闪，靠边停到应急车道",
      "ABS 能防抱死，但不保证缩短制动距离"
    ] },
    { icon: "⛰️", title: "下坡制动失效", items: [
      "抢挂<b>低速挡</b>，利用发动机制动",
      "平稳使用<b>驻车制动器</b>，不可猛拉",
      "驶入<b>紧急避险车道</b>",
      "紧急时可用车体刮擦路边障碍物减速"
    ] },
    { icon: "❄️", title: "冰雪与侧滑", items: [
      "冰雪：循车辙、加大车距、用发动机制动",
      "后轮侧滑：<b>向侧滑同一侧</b>轻转方向",
      "侧滑时<b>停止踩刹车</b>，急刹急转都禁忌",
      "泥泞：中低速挡匀速一次通过"
    ] },
    { icon: "💧", title: "涉水与雨天", items: [
      "漫水桥：低挡匀速通过，中途不停车",
      "涉水后：<b>间断轻踩</b>制动恢复效能",
      "开始下雨时的路面最容易侧滑",
      "积水路段减速，避免溅湿行人"
    ] },
    { icon: "💡", title: "灯光速记", items: [
      "会车：距来车 <b>150 米</b>以外改近光",
      "急弯 / 坡路 / 拱桥 / 人行横道：<b>交替远近光</b>",
      "隧道、跟车、照明良好：<b>近光灯</b>",
      "临时停车：危险报警闪光灯"
    ] },
    { icon: "🩹", title: "事故急救", items: [
      "原则：先避人后避物，先救命后治伤",
      "CPR：<b>30 : 2</b>，按压 <b>100~120 次/分</b>",
      "脊柱损伤：<b>硬板担架</b>；昏迷：侧卧位",
      "动脉出血：压迫<b>近心端</b>；烧伤：清水冲洗"
    ] }
  ];

  /* ---------- 视图：首页 ---------- */
  function viewHome() {
    const totalQ = QUESTIONS.length;
    const orderIdx = orderResumeIndex();
    const nJudge = QUESTIONS.filter(q => q.type === "judge").length;
    const nSingle = QUESTIONS.filter(q => q.type === "single").length;
    const nMulti = QUESTIONS.filter(q => q.type === "multi").length;
    const nPic = QUESTIONS.filter(q => q.img).length;
    const wrongCount = Object.keys(state.wrong).length;
    const favCount = state.fav.length;
    const acc = state.stats.total ? Math.round(state.stats.correct / state.stats.total * 100) : 0;
    const streak = calcStreak();
    const today = state.stats.days[todayStr()] || { answered: 0, correct: 0 };
    const cheatHtml = CHEATS.map(c => `
      <div class="cheat-card">
        <div class="cheat-title">${c.icon} ${c.title}</div>
        ${c.formula ? `<div class="cheat-formula">${c.formula}</div>` : ""}
        <ul class="cheat-list">${c.items.map(t => `<li>${t}</li>`).join("")}</ul>
      </div>`).join("");

    return `
    <section class="hero">
      <span class="hero-eyebrow">🚗 科目三 · 安全文明驾驶常识 · 全题库</span>
      <h2 class="hero-title">把易错题刷成<em>送分题</em></h2>
      <p class="hero-sub">全题库 ${totalQ} 题（判断 ${nJudge} · 单选 ${nSingle} · 多选 ${nMulti}）${today.answered ? ` · 今日已练 ${today.answered} 题` : ""}</p>
      <div class="hero-actions">
        <button class="btn btn-primary-strong" data-action="start" data-mode="quick">⚡ 随机练 10 题</button>
        <button class="btn btn-glass" data-action="start" data-mode="exam">📝 模拟考试</button>
      </div>
    </section>

    <div class="stats-row">
      <div class="stat"><span class="stat-val">${state.stats.total}</span><span class="stat-lbl">累计答题</span></div>
      <div class="stat stat--good"><span class="stat-val">${acc}<small>%</small></span><span class="stat-lbl">正确率</span></div>
      <div class="stat stat--bad"><span class="stat-val">${wrongCount}</span><span class="stat-lbl">待消灭错题</span></div>
      <div class="stat stat--fire"><span class="stat-val">${streak}<small>天</small></span><span class="stat-lbl">连续打卡</span></div>
    </div>

    <div class="section-head">
      <h3 class="section-title">选择练习模式</h3>
      <span class="section-hint">进度自动保存在本机</span>
    </div>
    <div class="mode-grid">
      <button class="mode-card mode-card--wide mode-card--order" data-action="start" data-mode="order">
        <span class="mode-ic" aria-hidden="true">📖</span>
        <span class="mode-info"><span class="mode-name">顺序练习</span><span class="mode-desc">${orderIdx ? `已刷 ${orderIdx} / ${totalQ} 题 · 点此继续` : `全题库 ${totalQ} 题 · 按题库顺序刷完`}</span></span>
        <span class="mode-go" aria-hidden="true">→</span>
      </button>
      <button class="mode-card mode-card--chapters" data-action="tab" data-view="chapters">
        <span class="mode-ic" aria-hidden="true">📚</span>
        <span class="mode-info"><span class="mode-name">章节练习</span><span class="mode-desc">${CHAPTERS.length} 章 · 按考点分类练习</span></span>
        <span class="mode-go" aria-hidden="true">→</span>
      </button>
      <button class="mode-card mode-card--random" data-action="start" data-mode="random">
        <span class="mode-ic" aria-hidden="true">🔀</span>
        <span class="mode-info"><span class="mode-name">随机练习</span><span class="mode-desc">打乱顺序 · 检验掌握度</span></span>
        <span class="mode-go" aria-hidden="true">→</span>
      </button>
      <button class="mode-card mode-card--wide mode-card--pic" data-action="start" data-mode="pic">
        <span class="mode-ic" aria-hidden="true">🖼️</span>
        <span class="mode-info"><span class="mode-name">图片题专项</span><span class="mode-desc">${nPic} 道带配图的题 · 标志 / 场景 / 动画截图</span></span>
        <span class="mode-go" aria-hidden="true">→</span>
      </button>
      <button class="mode-card mode-card--wrong ${wrongCount ? "" : "mode-empty"}" data-action="start" data-mode="wrong">
        <span class="mode-ic" aria-hidden="true">📕</span>
        <span class="mode-info"><span class="mode-name">错题重练</span><span class="mode-desc">${wrongCount ? `${wrongCount} 道待消灭 · 答对自动移出` : "暂无错题 · 先练几题"}</span></span>
        <span class="mode-go" aria-hidden="true">→</span>
      </button>
      <button class="mode-card mode-card--fav ${favCount ? "" : "mode-empty"}" data-action="start" data-mode="fav">
        <span class="mode-ic" aria-hidden="true">⭐</span>
        <span class="mode-info"><span class="mode-name">收藏练习</span><span class="mode-desc">${favCount ? `${favCount} 道收藏题` : "暂无收藏 · 答题时可收藏"}</span></span>
        <span class="mode-go" aria-hidden="true">→</span>
      </button>
      <button class="mode-card mode-card--wide mode-card--exam" data-action="start" data-mode="exam">
        <span class="mode-ic" aria-hidden="true">📝</span>
        <span class="mode-info"><span class="mode-name">模拟考试</span><span class="mode-desc">${EXAM_TOTAL} 题（判断 20 + 单选 20 + 多选 10）· ${EXAM_TIME / 60} 分钟 · ${EXAM_PASS} 分及格</span></span>
        <span class="mode-go" aria-hidden="true">→</span>
      </button>
    </div>

    <div class="section-head">
      <h3 class="section-title">高频考点速记</h3>
      <div class="cheat-nav">
        <button class="cheat-arrow" data-action="cheat-step" data-dir="-1" aria-label="上一张">‹</button>
        <span class="cheat-pos"><b id="cheatIdx">1</b>/${CHEATS.length}</span>
        <button class="cheat-arrow" data-action="cheat-step" data-dir="1" aria-label="下一张">›</button>
      </div>
    </div>
    <div class="cheat-scroll" id="cheatScroll">${cheatHtml}</div>
    <div class="cheat-dots" role="tablist" aria-label="速记卡切换">
      ${CHEATS.map((_, k) => `<button class="cheat-dot${k === 0 ? " on" : ""}" data-action="cheat-go" data-i="${k}" aria-label="第 ${k + 1} 张"></button>`).join("")}
    </div>

    <p class="disclaimer">题库共 ${totalQ} 题，整理自公开的科目三安全文明驾驶常识题库，仅供个人学习参考；题目与答案请以当地最新考试大纲及车管所考试为准。学习记录仅保存在本机浏览器中。</p>`;
  }

  /* ---------- 视图：章节列表 ---------- */
  function viewChapters() {
    const total = QUESTIONS.length;
    const orderIdx = orderResumeIndex();
    const items = CHAPTERS.map((c, i) => `<button class="chapter-item card" data-action="start-chapter" data-name="${esc(c.name)}">
        <span class="chapter-no">${i + 1}</span>
        <span class="chapter-info"><b>${esc(c.name)}</b><small>${c.count} 题</small></span>
        <span class="mode-go" aria-hidden="true">→</span>
      </button>`).join("");
    return `
    <div class="page-head"><h2>章节练习</h2><span class="count">共 ${CHAPTERS.length} 章 · ${total} 题</span></div>
    <button class="btn btn-primary btn-block" data-action="start" data-mode="order">📖 ${orderIdx ? `继续顺序练习（第 ${orderIdx + 1} 题）` : "不选章节，从第 1 题刷完全题库"}</button>
    <div class="chapter-list">${items}</div>`;
  }

  /* ---------- 视图：答题页 ---------- */
  function currentQ() { return byId[session.ids[session.idx]]; }

  function viewQuiz() {
    if (!session) return "";
    const q = currentQ();
    const n = session.ids.length;
    const i = session.idx;
    const minIdx = session.startIdx || 0;
    const picks = session.picks[i] || [];
    const revealed = !!session.revealed[i];
    const isExam = session.mode === "exam";
    const correct = revealed && eqSet(picks, q.answer);
    const opts = optList(q);
    const favOn = state.fav.includes(q.id);

    const optHtml = opts.map((text, oi) => {
      let cls = "opt";
      let mark = "";
      if (revealed) {
        cls += " disabled";
        const isAns = q.answer.includes(oi);
        const picked = picks.includes(oi);
        if (isAns) { cls += " correct"; mark = "✓"; }
        else if (picked) { cls += " wrong"; mark = "✕"; }
        else cls += " dim";
      } else if (picks.includes(oi)) {
        cls += " selected";
      }
      const key = q.type === "judge" ? (oi === 0 ? "对" : "错") : LETTERS[oi];
      return `<button class="${cls}" data-action="pick" data-i="${oi}" ${revealed ? "disabled" : ""}>
        <span class="opt-key">${key}</span>
        <span class="opt-text">${esc(text)}</span>
        ${mark ? `<span class="mark">${mark}</span>` : ""}
      </button>`;
    }).join("");

    let explain = "";
    if (revealed) {
      explain = `<div class="explain ${correct ? "good" : "bad"}">
        <div class="explain-head">
          <span class="explain-result">${correct ? "✅ 回答正确" : "❌ 回答错误"}</span>
          <span class="explain-ans">正确答案：<b>${answerText(q, q.answer)}</b>${correct ? "" : ` ｜ 你的答案：${answerText(q, picks)}`}</span>
        </div>
        <div class="explain-body">${esc(q.explain)}</div>
        ${session.mode === "wrong" && correct ? `<div class="explain-note">🎉 已移出错题本</div>` : ""}
        ${!correct && session.mode !== "exam" ? `<div class="explain-note" style="color:var(--amber)">已收录到错题本，之后可在「错题重练」里消灭它</div>` : ""}
      </div>`;
    }

    let footer;
    if (isExam) {
      footer = q.type === "multi" && !revealed
        ? `<div class="quiz-footer">
        <button class="btn btn-ghost" data-action="prev" ${i <= minIdx ? "disabled" : ""}>上一题</button>
        <button class="btn btn-primary btn-submit" data-action="submit-multi">提交答案${picks.length ? `（已选 ${picks.length}）` : ""}</button>
      </div>`
        : `<div class="quiz-footer">
        <button class="btn btn-ghost" data-action="prev" ${i <= minIdx ? "disabled" : ""}>上一题</button>
        ${i < n - 1
          ? `<button class="btn btn-primary" data-action="next">下一题 →</button>`
          : `<button class="btn btn-primary" data-action="exam-submit">交卷</button>`}
      </div>`;
    } else if (!revealed) {
      footer = `<div class="quiz-footer">
        <button class="btn btn-ghost" data-action="prev" ${i <= minIdx ? "disabled" : ""}>上一题</button>
        ${q.type === "multi"
          ? `<button class="btn btn-primary btn-submit" data-action="submit-multi">提交答案${picks.length ? `（已选 ${picks.length}）` : ""}</button>`
          : `<div class="footer-hint">点击选项即可作答</div>`}
      </div>`;
    } else {
      footer = `<div class="quiz-footer">
        <button class="btn btn-ghost" data-action="prev" ${i <= minIdx ? "disabled" : ""}>上一题</button>
        <button class="btn btn-primary" data-action="next">${i < n - 1 ? "下一题 →" : "完成练习 · 看结果"}</button>
      </div>`;
    }

    const answered = isExam ? Object.keys(session.revealed).filter(k => session.revealed[k]).length : i + (revealed ? 1 : 0);
    const pct = Math.max(2, (answered / n) * 100);

    return `
    <div class="quiz-head">
      <span class="quiz-mode-name">${esc(session.title || MODE_NAME[session.mode] || "练习")}</span>
      ${isExam ? `<span class="timer ${session.remaining <= 60 ? "low" : ""}" id="timer">⏱ ${fmtTime(session.remaining)}</span><button class="sheet-btn" data-action="sheet">答题卡</button>` : ""}
      <span class="quiz-count"><b>${i + 1}</b> / ${n}</span>
    </div>
    <div class="progress"><div class="progress-fill" style="width:${pct.toFixed(1)}%"></div></div>

    <div class="q-card card">
      <div class="q-meta">
        <span class="type-badge type-${q.type}">${TYPE_NAME[q.type]}</span>
        <span class="tag">${esc(q.tag)}</span>
        <button class="q-fav ${favOn ? "on" : ""}" data-action="fav" data-id="${q.id}">${favOn ? "★ 已收藏" : "☆ 收藏"}</button>
      </div>
      <h2 class="q-text">${esc(q.q)}</h2>
      ${imgHtml(q, "", true)}
      <div class="options">${optHtml}</div>
      ${q.type === "multi" && !revealed ? `<p class="multi-tip">多选题：选出所有正确选项后，点击「提交答案」</p>` : ""}
      ${explain}
    </div>
    ${footer}`;
  }

  /* ---------- 视图：结果页 ---------- */
  function viewResult() {
    const res = session && session.result;
    if (!res) return "";
    const isExam = res.mode === "exam";
    const wrongDetails = res.details.filter(d => !d.correct);
    let title;
    if (isExam) title = res.pass ? "考试通过，太棒了！" : "差一点点，再练一次！";
    else title = wrongDetails.length === 0 ? "全部答对，漂亮！" : "练习完成，错题已收录";
    const ringColor = isExam ? (res.pass ? "var(--green)" : "var(--red)") : (wrongDetails.length === 0 ? "var(--green)" : "var(--brand)");

    const reviewHtml = wrongDetails.map(d => {
      const q = byId[d.id];
      const opts = optList(q);
      const optHtml = opts.map((t, oi) => {
        let cls = "review-opt";
        const isAns = q.answer.includes(oi);
        const picked = d.picks.includes(oi);
        if (isAns) cls += " is-answer";
        else if (picked) cls += " is-wrongpick";
        return `<div class="${cls}">${q.type === "judge" ? "" : LETTERS[oi] + ". "}${esc(t)}${isAns ? " ✓" : picked ? " ✗" : ""}</div>`;
      }).join("");
      return `<div class="review-item card">
        <div class="q-meta"><span class="type-badge type-${q.type}">${TYPE_NAME[q.type]}</span><span class="tag">${esc(q.tag)}</span></div>
        <div class="review-q">${esc(q.q)}</div>
        ${imgHtml(q)}
        <div class="review-opts">${optHtml}</div>
        <div class="review-ans">正确答案：<b>${answerText(q, q.answer)}</b> ｜ 你的答案：${d.picks.length ? `<s>${answerText(q, d.picks)}</s>` : "未作答"}</div>
        <div class="review-explain">${esc(q.explain)}</div>
      </div>`;
    }).join("");

    return `
    <div class="card result-hero">
      <div class="ring" style="--p:${res.score};--ring-color:${ringColor}">
        <div class="ring-inner">
          <span class="ring-score">${res.score}<small>分</small></span>
          <span class="ring-lbl">${isExam ? "本次成绩" : "正确率"}</span>
        </div>
      </div>
      <div class="result-title">${title}</div>
      <div class="result-sub">${esc(res.title || MODE_NAME[res.mode])} · 用时 ${fmtTime(res.timeUsed)}${isExam ? ` · 每题 2 分 · ${EXAM_PASS} 分及格` : ""}</div>
      <div class="result-stats">
        <div class="result-stat"><b>${res.total}</b><span>题目数</span></div>
        <div class="result-stat"><b style="color:var(--green)">${res.correct}</b><span>答对</span></div>
        <div class="result-stat"><b style="color:var(--red)">${res.total - res.correct}</b><span>答错</span></div>
      </div>
      <div class="result-actions">
        <button class="btn btn-ghost" data-action="tab" data-view="home">返回首页</button>
        ${wrongDetails.length && !isExam ? `<button class="btn btn-soft" data-action="start" data-mode="wrong">重练错题</button>` : ""}
        <button class="btn btn-primary" data-action="restart">${isExam ? "再考一次" : "再来一组"}</button>
      </div>
    </div>
    ${wrongDetails.length
      ? `<div class="section-head"><h3 class="section-title">错题回顾</h3><span class="section-hint">共 ${wrongDetails.length} 题 · 已收录到错题本</span></div><div class="review-list">${reviewHtml}</div>`
      : `<div class="empty" style="margin-top:14px"><span class="empty-ic">🎉</span><b>没有错题</b><p>保持这个状态，继续加油！</p></div>`}`;
  }

  /* ---------- 视图：错题本 / 收藏 ---------- */
  function viewList(kind) {
    const isWrong = kind === "wrong";
    const ids = isWrong
      ? Object.keys(state.wrong).filter(id => byId[id]).sort((a, b) => (state.wrong[b].ts || 0) - (state.wrong[a].ts || 0))
      : state.fav.filter(id => byId[id]).slice().reverse();
    const title = isWrong ? "错题本" : "我的收藏";

    if (!ids.length) {
      const empty = isWrong
        ? { ic: "🎯", b: "错题本是空的", p: "练习中答错的题目会自动收录到这里，答对后自动移出" }
        : { ic: "⭐", b: "还没有收藏题目", p: "答题时点击题目右上角的「收藏」，重点题就不会丢" };
      return `<div class="page-head"><h2>${title}</h2></div>
        <div class="empty"><span class="empty-ic">${empty.ic}</span><b>${empty.b}</b><p>${empty.p}</p></div>`;
    }

    const items = ids.map(id => {
      const q = byId[id];
      const open = detailId === id;
      const wc = isWrong ? ((state.wrong[id] && state.wrong[id].count) || 1) : 0;
      let detail = "";
      if (open) {
        const opts = optList(q).map((t, oi) => {
          const isAns = q.answer.includes(oi);
          return `<div class="review-opt${isAns ? " is-answer" : ""}">${q.type === "judge" ? "" : LETTERS[oi] + ". "}${esc(t)}${isAns ? " ✓" : ""}</div>`;
        }).join("");
        detail = `<div class="list-detail">
          ${imgHtml(q)}
          <div class="review-opts">${opts}</div>
          <div class="review-ans">正确答案：<b>${answerText(q, q.answer)}</b></div>
          <div class="review-explain">${esc(q.explain)}</div>
        </div>`;
      }
      return `<div class="list-item card${open ? " open" : ""}">
        <div class="list-item-top">
          <span class="type-badge type-${q.type}">${TYPE_NAME[q.type]}</span>
          <span class="tag">${esc(q.tag)}</span>
          <span class="spacer"></span>
          ${isWrong ? `<span class="wrong-count">错 ${wc} 次</span>` : ""}
        </div>
        <div class="list-q" data-action="toggle-detail" data-id="${id}">${esc(q.q)}</div>
        ${detail}
        <div class="list-actions">
          <button class="btn btn-soft btn-sm" data-action="toggle-detail" data-id="${id}">${open ? "收起解析" : "查看解析"}</button>
          <button class="btn btn-ghost btn-sm" data-action="practice-one" data-kind="${kind}" data-id="${id}">练这题</button>
          <button class="btn btn-danger-soft btn-sm" data-action="${isWrong ? "remove-wrong" : "remove-fav"}" data-id="${id}">${isWrong ? "移出" : "取消收藏"}</button>
        </div>
      </div>`;
    }).join("");

    return `
    <div class="page-head"><h2>${title}</h2><span class="count">共 ${ids.length} 题</span></div>
    <div class="list-toolbar">
      <button class="btn btn-primary" data-action="start" data-mode="${kind}">${isWrong ? "全部重练" : "练习收藏题"}</button>
      ${isWrong ? `<button class="btn btn-ghost" data-action="clear-wrong">清空</button>` : ""}
    </div>
    <div class="card-list">${items}</div>`;
  }

  /* ---------- 视图：我的 ---------- */
  function viewMe() {
    const total = state.stats.total;
    const orderIdx = orderResumeIndex();
    const acc = total ? Math.round(state.stats.correct / total * 100) : 0;
    const today = state.stats.days[todayStr()] || { answered: 0, correct: 0 };
    const todayAcc = today.answered ? Math.round(today.correct / today.answered * 100) : 0;

    const days = [];
    for (let k = 6; k >= 0; k--) {
      const d = new Date();
      d.setDate(d.getDate() - k);
      const key = todayStr(d);
      const rec = state.stats.days[key] || { answered: 0 };
      days.push({ key, label: k === 0 ? "今天" : `${d.getMonth() + 1}/${d.getDate()}`, answered: rec.answered });
    }
    const maxA = Math.max(1, ...days.map(x => x.answered));
    const barHtml = days.map(x => `<div class="bar-col">
        <span class="bar-val">${x.answered || ""}</span>
        <div class="bar${x.key === todayStr() ? " today" : ""}" style="height:${Math.max(3, (x.answered / maxA) * 62)}px"></div>
        <span class="bar-lbl">${x.label}</span>
      </div>`).join("");

    const history = state.exams.slice(0, 10).map(e => `<div class="history-row">
        <span class="history-score ${e.pass ? "pass" : "fail"}">${e.score}</span>
        <span class="history-meta">答对 ${e.correct}/${e.total} · 用时 ${fmtTime(e.time || 0)}</span>
        <span class="history-date">${fmtDate(e.date)}</span>
      </div>`).join("");

    return `
    <div class="page-head"><h2>我的学习数据</h2></div>
    <div class="me-grid">
      <div class="card me-stat"><b>${total}</b><span>累计答题</span></div>
      <div class="card me-stat"><b style="color:var(--green)">${acc}%</b><span>总正确率</span></div>
      <div class="card me-stat"><b style="color:var(--brand)">${today.answered}</b><span>今日答题 · 正确率 ${todayAcc}%</span></div>
      <div class="card me-stat"><b style="color:var(--amber)">${calcStreak()} 天</b><span>连续打卡</span></div>
    </div>
    <div class="card panel">
      <div class="panel-title">📈 近 7 天答题量</div>
      <div class="bar-chart">${barHtml}</div>
    </div>
    <div class="card panel">
      <div class="panel-title">📝 模拟考试记录</div>
      ${history || `<p style="font-size:13px;color:var(--muted)">还没有模拟考试记录，去考一次试试吧。</p>`}
    </div>
    <div class="card panel">
      <div class="panel-title">🧹 数据管理</div>
      <p style="font-size:12.5px;color:var(--muted);margin-bottom:10px">顺序练习进度：${orderIdx ? `已刷 ${orderIdx} / ${QUESTIONS.length} 题，下一题是第 ${orderIdx + 1} 题` : "暂无"}</p>
      <div class="danger-row">
        <button class="btn btn-ghost btn-sm" data-action="clear-wrong-soft" ${Object.keys(state.wrong).length ? "" : "disabled"}>清空错题本</button>
        <button class="btn btn-ghost btn-sm" data-action="clear-fav-soft" ${state.fav.length ? "" : "disabled"}>清空收藏</button>
        <button class="btn btn-ghost btn-sm" data-action="reset-order" ${orderIdx ? "" : "disabled"}>重置顺序进度</button>
        <button class="btn btn-danger-soft btn-sm" data-action="reset-all">重置全部数据</button>
      </div>
    </div>
    <p class="disclaimer">题库共 ${QUESTIONS.length} 题（含 ${QUESTIONS.filter(q => q.img).length} 道配图题），整理自公开的科目三安全文明驾驶常识题库，仅供个人学习参考，请以当地最新考试大纲及官方题库为准。学习记录仅保存在本机浏览器中，清除浏览器数据会丢失记录。</p>`;
  }

  /* ---------- 渲染与顶栏 ---------- */
  function render(scroll) {
    const main = $("#main");
    let html = "";
    switch (view.name) {
      case "home": html = viewHome(); break;
      case "chapters": html = viewChapters(); break;
      case "quiz": html = viewQuiz(); break;
      case "result": html = viewResult(); break;
      case "wrong": html = viewList("wrong"); break;
      case "fav": html = viewList("fav"); break;
      case "me": html = viewMe(); break;
    }
    main.innerHTML = `<div class="view">${html}</div>`;
    syncFigures();
    updateChrome();
    if (view.name === "home") updateCheatNav();
    if (scroll) window.scrollTo(0, 0);
  }

  /* ---------- 速记卡横向滚动导航 ---------- */
  function cheatScrollEl() { return $("#cheatScroll"); }
  function cheatPad(sc) { return parseFloat(getComputedStyle(sc).paddingLeft) || 0; }
  function cheatStep() {
    const sc = cheatScrollEl();
    const card = sc && sc.querySelector(".cheat-card");
    return card ? card.getBoundingClientRect().width + 10 : 242;
  }
  function cheatIndex(sc) {
    const cards = sc.querySelectorAll(".cheat-card");
    const step = cheatStep();
    const idx = Math.round((sc.scrollLeft - cheatPad(sc)) / step);
    return Math.max(0, Math.min(cards.length - 1, idx));
  }
  function updateCheatNav() {
    const sc = cheatScrollEl();
    if (!sc) return;
    const cards = sc.querySelectorAll(".cheat-card");
    if (!cards.length) return;
    const idx = cheatIndex(sc);
    const cur = $("#cheatIdx");
    if (cur) cur.textContent = idx + 1;
    const prev = document.querySelector('[data-action="cheat-step"][data-dir="-1"]');
    const next = document.querySelector('[data-action="cheat-step"][data-dir="1"]');
    if (prev) prev.disabled = idx === 0;
    if (next) next.disabled = idx >= cards.length - 1;
    document.querySelectorAll(".cheat-dot").forEach((d, k) => d.classList.toggle("on", k === idx));
  }
  function cheatGo(i) {
    const sc = cheatScrollEl();
    if (!sc) return;
    const cards = sc.querySelectorAll(".cheat-card");
    if (!cards.length) return;
    const step = cheatStep();
    const max = sc.scrollWidth - sc.clientWidth;
    const target = Math.min(max, cheatPad(sc) + i * step);
    sc.scrollTo({ left: target, behavior: "smooth" });
  }
  function cheatStepBy(dir) {
    const sc = cheatScrollEl();
    if (!sc) return;
    const cards = sc.querySelectorAll(".cheat-card");
    if (!cards.length) return;
    const step = cheatStep();
    const max = sc.scrollWidth - sc.clientWidth;
    const idx = cheatIndex(sc);
    const target = Math.max(0, Math.min(max, cheatPad(sc) + (idx + dir) * step));
    sc.scrollTo({ left: target, behavior: "smooth" });
  }

  /* 桌面端鼠标按住横向拖动速记卡（触屏用原生滑动） */
  let cheatDrag = null;
  document.addEventListener("pointerdown", e => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    const sc = e.target.closest(".cheat-scroll");
    if (!sc) return;
    cheatDrag = { sc, pointerId: e.pointerId, startX: e.clientX, startLeft: sc.scrollLeft };
    sc.classList.add("dragging");
    sc.style.scrollSnapType = "none";
    try { sc.setPointerCapture(e.pointerId); } catch (err) {}
    e.preventDefault();
  });
  document.addEventListener("pointermove", e => {
    if (!cheatDrag) return;
    cheatDrag.sc.scrollLeft = cheatDrag.startLeft - (e.clientX - cheatDrag.startX);
  });
  function endCheatDrag(e) {
    if (!cheatDrag) return;
    const sc = cheatDrag.sc;
    try { sc.releasePointerCapture(cheatDrag.pointerId); } catch (err) {}
    sc.classList.remove("dragging");
    sc.style.scrollSnapType = "";
    cheatDrag = null;
    updateCheatNav();
  }
  document.addEventListener("pointerup", endCheatDrag);
  document.addEventListener("pointercancel", endCheatDrag);
  document.addEventListener("scroll", () => {
    if (view.name === "home" && !cheatDrag) updateCheatNav();
  }, true);
  window.addEventListener("resize", () => {
    if (view.name === "home") updateCheatNav();
  });

  function updateChrome() {
    const name = view.name;
    const inQuiz = name === "quiz" || name === "result";
    $("#btnBack").hidden = name === "home";
    $("#tabbar").hidden = inQuiz;
    $("#app").classList.toggle("no-tab", inQuiz);
    document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active",
      t.dataset.tab === name || (name === "chapters" && t.dataset.tab === "home")));
    const wc = Object.keys(state.wrong).length;
    const fc = state.fav.length;
    const bw = $("#badgeWrong"), bf = $("#badgeFav");
    bw.hidden = wc === 0; bw.textContent = wc > 99 ? "99+" : wc;
    bf.hidden = fc === 0; bf.textContent = fc > 99 ? "99+" : fc;
    $("#streakChip").textContent = `🔥 连续 ${calcStreak()} 天`;
  }

  /* ---------- 弹层 ---------- */
  function showSheet(inner) {
    modal = { type: "sheet" };
    $("#toast").classList.remove("show");
    $("#modalRoot").innerHTML = `<div class="modal-mask" data-action="mask-close"><div class="sheet">${inner}</div></div>`;
    document.body.style.overflow = "hidden";
  }
  function showConfirm(title, text, onOk, okText) {
    modal = { type: "confirm", onOk };
    $("#toast").classList.remove("show");
    $("#modalRoot").innerHTML = `<div class="modal-mask" data-action="mask-close"><div class="dialog" role="dialog" aria-modal="true">
      <h4>${esc(title)}</h4><p>${esc(text)}</p>
      <div class="dialog-actions"><button class="btn btn-ghost" data-action="close-modal">取消</button><button class="btn btn-primary" data-action="modal-ok">${esc(okText || "确定")}</button></div>
    </div></div>`;
    document.body.style.overflow = "hidden";
  }
  function showImage(src) {
    modal = { type: "img" };
    $("#toast").classList.remove("show");
    $("#modalRoot").innerHTML = `<div class="modal-mask img-mask" data-action="mask-close"><img class="zoom-img" src="${esc(src)}" alt="题目配图" data-action="mask-close"></div>`;
    document.body.style.overflow = "hidden";
  }
  function closeModal() {
    modal = null;
    $("#modalRoot").innerHTML = "";
    document.body.style.overflow = "";
  }

  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 1800);
  }

  /* ---------- 答题逻辑 ---------- */
  function recordAnswer(id, correct, mode) {
    if (!byId[id]) return;
    state.stats.total++;
    if (correct) state.stats.correct++;
    const key = todayStr();
    const d = state.stats.days[key] || (state.stats.days[key] = { answered: 0, correct: 0 });
    d.answered++;
    if (correct) d.correct++;
    if (!correct) {
      const w = state.wrong[id] || { count: 0, ts: 0 };
      w.count++;
      w.ts = Date.now();
      state.wrong[id] = w;
    } else if (mode === "wrong") {
      delete state.wrong[id];
    }
    save();
  }

  function stopTimer() {
    if (session && session.timerId) { clearInterval(session.timerId); session.timerId = null; }
  }

  function startTimer() {
    stopTimer();
    session.timerId = setInterval(() => {
      if (!session || session.mode !== "exam" || session.submitted) { stopTimer(); return; }
      const remaining = Math.max(0, Math.ceil((session.endAt - Date.now()) / 1000));
      if (remaining === session.remaining && remaining > 0) return;
      session.remaining = remaining;
      const el = $("#timer");
      if (el) {
        el.textContent = `⏱ ${fmtTime(remaining)}`;
        el.classList.toggle("low", remaining <= 60);
      }
      if (remaining <= 0) {
        stopTimer();
        doSubmitExam();
      }
    }, 250);
  }

  function buildExam() {
    const pick = (t, n) => shuffle(QUESTIONS.filter(q => q.type === t).map(q => q.id)).slice(0, n);
    const ids = [...pick("judge", 20), ...pick("single", 20), ...pick("multi", 10)];
    if (ids.length < EXAM_TOTAL) {
      const rest = shuffle(QUESTIONS.map(q => q.id).filter(id => !ids.includes(id)));
      ids.push(...rest.slice(0, EXAM_TOTAL - ids.length));
    }
    return ids.slice(0, EXAM_TOTAL);
  }

  function startMode(mode, customIds, title) {
    let ids;
    if (customIds) {
      ids = customIds.filter(id => byId[id]);
      if (!ids.length) { toast("没有可练习的题目"); return; }
    } else if (mode === "order") {
      ids = QUESTIONS.map(q => q.id);
    } else if (mode === "random") {
      ids = shuffle(QUESTIONS.map(q => q.id));
    } else if (mode === "quick") {
      ids = shuffle(QUESTIONS.map(q => q.id)).slice(0, 10);
    } else if (mode === "pic") {
      ids = shuffle(QUESTIONS.filter(q => q.img).map(q => q.id));
    } else if (mode === "wrong") {
      ids = shuffle(Object.keys(state.wrong).filter(id => byId[id]));
      if (!ids.length) { toast("错题本还是空的，先去练几题吧"); return; }
    } else if (mode === "fav") {
      ids = shuffle(state.fav.filter(id => byId[id]));
      if (!ids.length) { toast("还没有收藏题目"); return; }
    } else if (mode === "exam") {
      ids = buildExam();
    } else {
      ids = [];
    }
    if (!ids.length) { toast("题库为空"); return; }

    let startIdx = 0;
    if (mode === "order" && !customIds) startIdx = orderResumeIndex();

    stopTimer();
    const now = Date.now();
    session = {
      mode, title: title || MODE_NAME[mode] || "练习", ids, idx: startIdx, startIdx, picks: {}, revealed: {}, results: {}, submitted: false,
      startAt: now, remaining: mode === "exam" ? EXAM_TIME : 0,
      endAt: mode === "exam" ? now + EXAM_TIME * 1000 : 0, timerId: null, result: null
    };
    closeModal();
    view = { name: "quiz" };
    if (mode === "exam") startTimer();
    render(true);
    if (mode === "order" && startIdx > 0) toast(`已从第 ${startIdx + 1} 题继续`);
  }

  function startChapter(name) {
    const ids = QUESTIONS.filter(q => q.tag === name).map(q => q.id);
    startMode("chapter", ids, "章节 · " + name);
  }

  function onPick(oi) {
    if (!session || session.submitted) return;
    const q = currentQ();
    const i = session.idx;
    if (session.revealed[i]) return;
    let picks = session.picks[i] || [];

    if (q.type === "multi") {
      picks = picks.includes(oi) ? picks.filter(x => x !== oi) : picks.concat(oi);
      if (picks.length) session.picks[i] = picks; else delete session.picks[i];
      render(false);
      return;
    }
    session.picks[i] = [oi];
    gradeCurrent();
  }

  function gradeCurrent() {
    const q = currentQ();
    const i = session.idx;
    const picks = session.picks[i] || [];
    const correct = eqSet(picks, q.answer);
    session.revealed[i] = true;
    session.results[i] = correct;
    if (session.mode !== "exam") recordAnswer(q.id, correct, session.mode);
    if (session.mode === "order") {
      state.orderNextId = session.ids[i + 1] || null;
      save();
    }
    render(false);
    ensureExplainVisible();
  }

  function ensureExplainVisible() {
    requestAnimationFrame(() => {
      const ex = document.querySelector(".explain");
      if (!ex) return;
      const r = ex.getBoundingClientRect();
      if (r.bottom > window.innerHeight - 70) ex.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }

  function onSubmitMulti() {
    if (!session || session.submitted) return;
    const i = session.idx;
    if (session.revealed[i]) return;
    if (!(session.picks[i] || []).length) {
      toast("请先选择答案");
      const opts = document.querySelector(".options");
      if (opts) { opts.classList.remove("shake"); void opts.offsetWidth; opts.classList.add("shake"); }
      return;
    }
    gradeCurrent();
  }

  function onNext() {
    if (!session || session.submitted) return;
    if (session.idx < session.ids.length - 1) {
      session.idx++;
      render(true);
      return;
    }
    if (session.mode === "exam") { submitExam(false); return; }
    finishPractice();
  }

  function onPrev() {
    if (!session || session.submitted) return;
    if (session.idx > (session.startIdx || 0)) { session.idx--; render(true); }
  }

  function finishPractice() {
    const from = session.startIdx || 0;
    let correct = 0;
    const details = session.ids.slice(from).map((id, k) => {
      const i = from + k;
      const ok = !!session.results[i];
      if (ok) correct++;
      return { id, picks: (session.picks[i] || []).slice(), correct: ok };
    });
    const total = details.length;
    session.result = {
      mode: session.mode, title: session.title, total, correct,
      score: Math.round((correct / total) * 100), pass: null,
      timeUsed: Math.floor((Date.now() - session.startAt) / 1000),
      details, wrongIds: details.filter(d => !d.correct).map(d => d.id)
    };
    view = { name: "result" };
    render(true);
  }

  function submitExam(auto) {
    if (!session || session.mode !== "exam" || session.submitted) return;
    if (!auto) {
      const unanswered = session.ids.filter((_, i) => !session.revealed[i]).length;
      if (unanswered > 0) {
        showConfirm("确认交卷？", `还有 ${unanswered} 题未作答，交卷后未答题将按答错计算。`, doSubmitExam, "确认交卷");
        return;
      }
    }
    doSubmitExam();
  }

  function doSubmitExam() {
    if (!session || session.mode !== "exam" || session.submitted) return;
    closeModal();
    stopTimer();
    let correct = 0;
    const details = session.ids.map((id, i) => {
      const q = byId[id];
      const picks = (session.picks[i] || []).slice();
      const ok = !!session.revealed[i] && picks.length > 0 && eqSet(picks, q.answer);
      if (ok) correct++;
      recordAnswer(id, ok, "exam");
      return { id, picks, correct: ok };
    });
    const total = session.ids.length;
    const score = Math.round((correct / total) * 100);
    const pass = score >= EXAM_PASS;
    const timeUsed = Math.min(EXAM_TIME, Math.max(0, Math.floor((Date.now() - session.startAt) / 1000)));
    state.exams.unshift({ date: Date.now(), score, correct, total, pass, time: timeUsed });
    if (state.exams.length > 30) state.exams.length = 30;
    save();
    session.result = {
      mode: "exam", title: "模拟考试", total, correct, score, pass, timeUsed,
      details, wrongIds: details.filter(d => !d.correct).map(d => d.id)
    };
    session.submitted = true;
    view = { name: "result" };
    render(true);
  }

  function toggleFav(id) {
    if (state.fav.includes(id)) {
      state.fav = state.fav.filter(x => x !== id);
      toast("已取消收藏");
    } else {
      state.fav.push(id);
      toast("已收藏，可在「收藏」页查看");
    }
    save();
    render(false);
  }

  function openSheet() {
    if (!session || session.mode !== "exam") return;
    const doneCount = session.ids.filter((_, i) => !!session.revealed[i]).length;
    const cells = session.ids.map((_, i) => {
      const done = !!session.revealed[i];
      const cls = "sheet-num" + (done ? " done" : "") + (i === session.idx ? " current" : "");
      return `<button class="${cls}" data-action="jump" data-i="${i}">${i + 1}</button>`;
    }).join("");
    showSheet(`<div class="sheet-grip"></div>
      <div class="sheet-head">
        <h3>答题卡</h3>
        <span style="font-size:12px;color:var(--muted);margin-right:10px">已答 ${doneCount} / ${session.ids.length}</span>
        <button class="link-btn" data-action="close-modal">关闭</button>
      </div>
      <div class="sheet-grid">${cells}</div>
      <div class="sheet-legend">
        <span><i style="background:var(--brand-soft);border:1px solid #bcd3fb"></i>已答</span>
        <span><i style="background:var(--surface-2);border:1px solid var(--line)"></i>未答</span>
        <span><i style="background:var(--brand)"></i>当前</span>
      </div>`);
  }

  /* ---------- 导航 ---------- */
  function go(name) {
    stopTimer();
    session = null;
    detailId = null;
    closeModal();
    view = { name };
    render(true);
  }

  function confirmExamExit(target) {
    if (view.name !== "quiz" || !session || session.mode !== "exam" || session.submitted) return false;
    showConfirm("退出考试？", "当前作答不会保存，确定要退出模拟考试吗？", () => { stopTimer(); session = null; go(target); }, "退出");
    return true;
  }

  function onBack() {
    if (!confirmExamExit("home")) go("home");
  }

  /* ---------- 事件委托 ---------- */
  document.addEventListener("click", e => {
    const el = e.target.closest("[data-action]");
    if (!el) return;
    const act = el.dataset.action;
    switch (act) {
      case "tab": {
        const target = el.dataset.view;
        if (target === view.name && view.name !== "quiz") { window.scrollTo({ top: 0, behavior: "smooth" }); break; }
        if (confirmExamExit(target)) break;
        go(target);
        break;
      }
      case "start": startMode(el.dataset.mode); break;
      case "cheat-step": cheatStepBy(+el.dataset.dir); break;
      case "cheat-go": cheatGo(+el.dataset.i); break;
      case "restart": {
        const r = session && session.result;
        if (r && r.mode === "chapter") startMode("chapter", r.details.map(d => d.id), r.title);
        else if (r) startMode(r.mode);
        break;
      }
      case "start-chapter": startChapter(el.dataset.name); break;
      case "pick": onPick(+el.dataset.i); break;
      case "submit-multi": onSubmitMulti(); break;
      case "next": onNext(); break;
      case "prev": onPrev(); break;
      case "fav": toggleFav(el.dataset.id); break;
      case "exam-submit": submitExam(false); break;
      case "sheet": openSheet(); break;
      case "zoom-img": {
        const fig = el.closest(".q-figure");
        if (fig && fig.classList.contains("is-error")) { retryFigure(fig); break; }
        showImage(fig ? (fig.dataset.src || fig.querySelector("img")?.getAttribute("src")) : (el.dataset.src || el.getAttribute("src")));
        break;
      }
      case "jump": {
        const i = +el.dataset.i;
        closeModal();
        if (session) { session.idx = i; render(true); }
        break;
      }
      case "close-modal": closeModal(); break;
      case "mask-close": if (e.target === el) closeModal(); break;
      case "modal-ok": {
        const fn = modal && modal.onOk;
        closeModal();
        if (fn) fn();
        break;
      }
      case "toggle-detail":
        detailId = detailId === el.dataset.id ? null : el.dataset.id;
        render(false);
        break;
      case "practice-one":
        startMode(el.dataset.kind === "fav" ? "fav" : "wrong", [el.dataset.id]);
        break;
      case "remove-wrong":
        delete state.wrong[el.dataset.id];
        save();
        render(false);
        toast("已移出错题本");
        break;
      case "remove-fav":
        state.fav = state.fav.filter(x => x !== el.dataset.id);
        save();
        render(false);
        toast("已取消收藏");
        break;
      case "clear-wrong":
      case "clear-wrong-soft":
        showConfirm("清空错题本？", "清空后错题记录将无法恢复。", () => {
          state.wrong = {};
          save();
          detailId = null;
          render(false);
          toast("错题本已清空");
        }, "清空");
        break;
      case "clear-fav-soft":
        showConfirm("清空收藏？", "清空后收藏的题目将无法恢复。", () => {
          state.fav = [];
          save();
          render(false);
          toast("收藏已清空");
        }, "清空");
        break;
      case "reset-all":
        showConfirm("重置全部数据？", "答题记录、错题本、收藏、顺序练习进度和考试记录都将被清空，且无法恢复。", () => {
          state = defaultState();
          save();
          session = null;
          detailId = null;
          toast("已重置全部数据");
          go("home");
        }, "重置");
        break;
      case "reset-order":
        showConfirm("重置顺序练习进度？", "下次顺序练习将从第 1 题开始；答题统计、错题本和收藏不会受影响。", () => {
          state.orderNextId = null;
          save();
          render(false);
          toast("顺序练习进度已重置");
        }, "重置");
        break;
    }
  });

  document.addEventListener("keydown", e => {
    if (modal) {
      if (e.key === "Escape") closeModal();
      return;
    }
    if (view.name !== "quiz" || !session || session.submitted) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const q = currentQ();
    const i = session.idx;
    const key = e.key.toLowerCase();
    const map = { "1": 0, "2": 1, "3": 2, "4": 3, "a": 0, "b": 1, "c": 2, "d": 3 };
    if (key in map) {
      const oi = map[key];
      if (oi < optList(q).length) { e.preventDefault(); onPick(oi); }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!session.revealed[i] && q.type === "multi") {
        onSubmitMulti();
      } else if (session.mode === "exam") {
        if (i < session.ids.length - 1) onNext(); else submitExam(false);
      } else if (session.revealed[i]) {
        onNext();
      }
    } else if (e.key === "ArrowRight") {
      if (session.mode === "exam") {
        if (session.revealed[i] || q.type !== "multi") onNext();
      } else if (session.revealed[i]) {
        onNext();
      }
    } else if (e.key === "ArrowLeft") {
      onPrev();
    } else if (key === "f") {
      toggleFav(q.id);
    }
  });

  $("#btnBack").addEventListener("click", onBack);

  /* ---------- 启动 ---------- */
  render(true);

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }
})();
