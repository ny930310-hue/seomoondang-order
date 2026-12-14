/* 세문당 진행상태 페이지 실시간 반영 스크립트
 *
 * 정적 HTML(status/<slug>.html)은 그대로 기본값(fallback)으로 두고,
 * 페이지를 열 때 data/orders.json 을 캐시 없이 새로 읽어 관리자 페이지에서
 * 바꾼 진행 단계·결제 상태·납기·송장·시안 사진을 화면에 덮어쓴다.
 *
 * 쓰는 법: 페이지에서
 *   <script>window.SMD_SLUG = "ilsung";</script>
 *   <script src="../assets/status-live.js" defer></script>
 */
(function () {
  var SLUG = window.SMD_SLUG;
  if (!SLUG) return;

  var STAGE_TEXT = ["접수 완료", "제작 대기", "후가공 중", "출고 준비", "출고 완료"];
  var STAGE_NOTE = [
    "주문이 접수되었습니다. 시안·제작 일정을 잡고 있습니다.",
    "주문이 접수되어 제작 순서를 기다리고 있습니다.",
    "후가공 작업을 진행하고 있습니다.",
    "제작과 포장이 끝나 출고를 준비하고 있습니다.",
    "출고가 완료되었습니다."
  ];
  var STAGE_LABELS = ["접수", "제작 중", "후가공 진행", "출고 준비", "출고 완료"];
  var VER_LABELS = { v1: "1차 시안", v2: "수정 시안", v3: "수정 시안 2", final: "최종 시안" };
  var WEEKDAY = ["월", "화", "수", "목", "금", "토", "일"];

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(n) {
    n = Number(n) || 0;
    return n > 0 ? n.toLocaleString("ko-KR") + "원" : "";
  }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function fmtDue(v) {
    if (!v) return "협의 중";
    var m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
    if (!m) return v;
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    var out = m[1] + "년 " + (+m[2]) + "월 " + (+m[3]) + "일 (" + WEEKDAY[(d.getDay() + 6) % 7] + ")";
    if (m[4]) out += " " + m[4] + ":" + m[5];
    return out;
  }
  function payState(o) {
    if (o.payment === "결제완료") return "paid";
    if (o.payment === "입금대기") return "pending";
    return Number(o.amount) > 0 ? "unpaid" : "none";
  }
  var PAY_TEXT = { paid: "결제완료", pending: "입금대기", unpaid: "미결제", none: "결제 확인 중" };
  var PAY_HEAD = { paid: "결제 확인 완료", pending: "입금 확인 중", unpaid: "입금 계좌 안내", none: "입금 계좌 안내" };
  function payHint(o, st) {
    var amt = money(o.amount);
    if (st === "paid") return (amt ? amt + " 입금이 확인되었습니다" : "입금이 확인되었습니다") + ". 따로 입금하실 금액은 없습니다.";
    if (st === "pending") return "입금 확인 중입니다. 확인이 끝나면 이 화면의 결제 상태가 '결제완료'로 바뀝니다.";
    if (st === "unpaid") return "입금 후 발주 내용을 카톡·문자로 보내 주시면 제작이 진행됩니다.";
    return "결제 여부는 세문당에서 확인하고 있습니다. 궁금하시면 아래 번호로 문의해 주세요.";
  }

  /* ---------------- 송장 · 실시간 배송조회 ---------------- */
  // 입력값에 적힌 택배사 이름을 알아내 조회 검색어에 붙인다. (예: "CJ 1234-5678-9012" → CJ대한통운)
  var CARRIERS = [
    { re: /(cj|씨제이|대한통운)/i, name: "CJ대한통운" },
    { re: /(로젠)/, name: "로젠택배" },
    { re: /(한진)/, name: "한진택배" },
    { re: /(롯데|현대택배)/, name: "롯데택배" },
    { re: /(우체국|epost|등기)/i, name: "우체국택배" },
    { re: /(경동)/, name: "경동택배" },
    { re: /(대신)/, name: "대신택배" },
    { re: /(합동)/, name: "합동택배" },
    { re: /(천일)/, name: "천일택배" },
    { re: /(kgb)/i, name: "KGB택배" },
    { re: /(용마)/, name: "용마로지스" },
    { re: /(쿠팡)/, name: "쿠팡" },
    { re: /(gs25|cu편의점|편의점)/i, name: "CU편의점택배" },
    { re: /(ems)/i, name: "EMS" },
    { re: /(dhl)/i, name: "DHL" },
    { re: /(fedex)/i, name: "FedEx" },
    { re: /(ups)/i, name: "UPS" }
  ];
  // 적힌 글에서 택배사 이름을 찾고, 그 이름을 뺀 나머지(번호 부분)도 함께 돌려준다.
  // "GS25 1234-5678"처럼 택배사 이름에 숫자가 섞여 있어도 번호를 헷갈리지 않게 하려는 것.
  function carrierMatch(raw) {
    var s = String(raw == null ? "" : raw);
    for (var i = 0; i < CARRIERS.length; i++) {
      if (CARRIERS[i].re.test(s)) return { name: CARRIERS[i].name, rest: s.replace(CARRIERS[i].re, " ") };
    }
    return { name: "", rest: s };
  }
  function carrierName(raw) { return carrierMatch(raw).name; }

  // 송장 한 칸에 여러 번호를 적을 수 있다 — 쉼표(,), 세미콜론(;), 줄바꿈으로 구분한다.
  // 예) "CJ대한통운 1234-5678-9012, 9876-5432-1098" → 두 번호 모두 CJ대한통운으로 조회
  function splitTracking(raw) {
    return String(raw == null ? "" : raw)
      .split(/[,;\r\n]+/)
      .map(function (s) { return s.replace(/\s+/g, " ").trim(); })
      .filter(function (s) { return s.length > 0; });
  }
  // 조각마다 번호와 조회 링크를 만든다. 택배사를 안 적은 조각은 앞 조각의 택배사를 물려받고,
  // 숫자가 4자리 미만인 조각(택배사 이름만 적힌 경우)은 번호로 보지 않고 건너뛴다.
  function trackList(tracking) {
    var out = [];
    var lastCarrier = "";
    splitTracking(tracking).forEach(function (seg) {
      var hit = carrierMatch(seg);
      if (hit.name) lastCarrier = hit.name;
      var digits = (hit.rest.match(/\d/g) || []).join("");
      if (digits.length < 4) return;
      var carrier = hit.name || lastCarrier;
      var query = carrier ? carrier + " " + digits : digits + " 배송조회";
      out.push({
        raw: seg,
        label: (hit.name || !carrier) ? seg : carrier + " " + digits,
        digits: digits,
        carrier: carrier,
        query: query,
        url: "https://search.naver.com/search.naver?query=" + encodeURIComponent(query)
      });
    });
    return out;
  }
  function trackCss() {
    if (document.getElementById("smdTrkCss")) return;
    var st = document.createElement("style");
    st.id = "smdTrkCss";
    st.textContent = [
      ".kv dd .tk-no{font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:.01em}",
      ".tk-acts{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;margin-left:7px;vertical-align:middle}",
      ".tk-go,.tk-copy{display:inline-flex;align-items:center;gap:4px;font:inherit;font-size:12.5px;font-weight:700;line-height:1.2;padding:6px 11px;border-radius:999px;white-space:nowrap;cursor:pointer;border:1px solid transparent;text-decoration:none}",
      ".tk-go{color:#fff;background:var(--accent,#0f766e);border-color:var(--accent,#0f766e)}",
      ".tk-copy{color:var(--accent,#0f766e);background:var(--accent-soft,#e6f2ef);border-color:#cfe6e1}",
      ".tk-go:active,.tk-copy:active{transform:translateY(1px)}",
      ".tk-pending{color:var(--muted,#8a8578);font-size:13px}",
      ".tk-list{display:block}",
      ".tk-row{display:block;padding:2px 0}",
      ".tk-row + .tk-row{margin-top:6px;padding-top:8px;border-top:1px dashed var(--line,#e4e0d6)}",
      "@media (max-width:420px){.tk-acts{display:flex;margin-left:0;margin-top:6px}}",
      "@media print{.tk-acts{display:none !important}}"
    ].join("\n");
    document.head.appendChild(st);
  }
  function trackActsHtml(tk) {
    return '<span class="tk-acts">' +
      '<a class="tk-go" href="' + esc(tk.url) + '" target="_blank" rel="noopener">🚚 배송조회</a>' +
      '<button type="button" class="tk-copy" data-act="trk-copy" data-no="' + esc(tk.digits) + '">📋 복사</button>' +
      "</span>";
  }
  // 송장이 여러 개면 한 줄에 하나씩 쌓고, 번호마다 배송조회·복사 버튼을 따로 붙인다.
  function trackCellHtml(o, stage) {
    var list = trackList(o.tracking);
    if (!list.length) {
      return '<span class="tk-pending">' + (stage >= 4 ? "등록 예정" : "출고 시 안내") + "</span>";
    }
    if (list.length === 1) {
      return '<span class="tk-no">' + esc(list[0].raw) + "</span>" + trackActsHtml(list[0]);
    }
    return '<span class="tk-list">' + list.map(function (tk) {
      return '<span class="tk-row"><span class="tk-no">' + esc(tk.label) + "</span>" + trackActsHtml(tk) + "</span>";
    }).join("") + "</span>";
  }

  /* ---------------- 시안 사진 ---------------- */
  function verOrder(k) {
    if (k === "final") return [2, 0];
    if (k === "etc") return [3, 0];
    var m = String(k).match(/^v(\d+)$/);
    return [1, m ? +m[1] : 99];
  }
  function verLabel(k) {
    if (k === "final") return VER_LABELS.final;
    if (k === "etc") return "참고 시안";
    var m = String(k).match(/^v(\d+)$/);
    if (!m) return "참고 시안";
    if (VER_LABELS[k]) return VER_LABELS[k];
    return "수정 시안 " + (+m[1] - 1);
  }
  function groupDesigns(list) {
    var groups = {};
    (list || []).forEach(function (d) {
      var path = typeof d === "string" ? d : d && d.path;
      if (!path) return;
      var name = path.split("/").pop().toLowerCase();
      var m = name.match(/^(v\d+|final)[-_ ]?/);
      var key = m ? m[1] : "etc";
      (groups[key] = groups[key] || []).push(path);
    });
    return Object.keys(groups)
      .sort(function (a, b) {
        var oa = verOrder(a), ob = verOrder(b);
        return oa[0] - ob[0] || oa[1] - ob[1];
      })
      .map(function (k) { return { key: k, label: verLabel(k), files: groups[k] }; });
  }

  var lbEl = null, lbImg = null, lbCap = null, lbList = [], lbIndex = 0;
  function buildLb() {
    if (lbEl) return lbEl;
    lbEl = document.createElement("div");
    lbEl.className = "lb-backdrop";
    lbEl.innerHTML =
      '<button type="button" class="lb-close" aria-label="닫기">×</button>' +
      '<button type="button" class="lb-nav prev" aria-label="이전 사진">‹</button>' +
      '<img alt="시안 크게 보기" />' +
      '<button type="button" class="lb-nav next" aria-label="다음 사진">›</button>' +
      '<div class="lb-cap"></div>';
    document.body.appendChild(lbEl);
    lbImg = lbEl.querySelector("img");
    lbCap = lbEl.querySelector(".lb-cap");
    lbEl.querySelector(".lb-close").addEventListener("click", closeLb);
    lbEl.querySelector(".prev").addEventListener("click", function () { showLb(lbIndex - 1); });
    lbEl.querySelector(".next").addEventListener("click", function () { showLb(lbIndex + 1); });
    lbEl.addEventListener("click", function (e) { if (e.target === lbEl) closeLb(); });
    document.addEventListener("keydown", function (e) {
      if (!lbEl.classList.contains("on")) return;
      if (e.key === "Escape") closeLb();
      else if (e.key === "ArrowLeft") showLb(lbIndex - 1);
      else if (e.key === "ArrowRight") showLb(lbIndex + 1);
    });
    return lbEl;
  }
  function showLb(i) {
    if (!lbList.length) return;
    lbIndex = (i + lbList.length) % lbList.length;
    var s = lbList[lbIndex];
    lbImg.src = s.getAttribute("data-src");
    lbCap.textContent = (s.getAttribute("data-label") || "") + "  (" + (lbIndex + 1) + "/" + lbList.length + ")";
    lbEl.classList.add("on");
    document.body.style.overflow = "hidden";
  }
  function closeLb() {
    if (!lbEl) return;
    lbEl.classList.remove("on");
    lbImg.src = "";
    document.body.style.overflow = "";
  }

  function renderDesigns(box, designs) {
    if (!box) return;
    var head = box.querySelector("h2");
    var groups = groupDesigns(designs);
    if (!groups.length) {
      box.innerHTML =
        (head ? head.outerHTML : "<h2>🎨 시안 확인 및 수정 요청</h2>") +
        '<div class="design-empty"><p>🎨 시안 준비 중입니다. 등록되면 이곳에서 바로 확인하실 수 있어요.</p>' +
        '<p class="design-empty-sub">시안이 올라오면 버전별로 크게 보시고, 수정할 부분을 코멘트로 남겨 주세요.</p></div>';
      return;
    }
    var tabs = [], panels = [];
    groups.forEach(function (v, i) {
      var on = i === 0;
      tabs.push(
        '<button type="button" class="ver-tab' + (on ? " is-on" : "") + '" role="tab" aria-selected="' +
        (on ? "true" : "false") + '" data-ver="' + esc(v.key) + '" data-label="' + esc(v.label) + '">' +
        esc(v.label) + '<span class="ver-count">' + v.files.length + "</span></button>"
      );
      var shots = v.files.map(function (src, j) {
        var cap = v.label + " " + (j + 1);
        var full = src.charAt(0) === "/" ? src : "../" + src.replace(/^\.\//, "");
        return '<button type="button" class="shot" data-src="' + esc(full) + '" data-label="' + esc(cap) + '">' +
          '<img src="' + esc(full) + '" alt="' + esc(cap) + '" loading="lazy" /></button>';
      }).join("");
      panels.push('<div class="ver-panel' + (on ? " is-on" : "") + '" role="tabpanel" data-ver="' + esc(v.key) + '">' +
        '<div class="shot-grid">' + shots + "</div></div>");
    });
    box.innerHTML =
      (head ? head.outerHTML : "<h2>🎨 시안 확인 및 수정 요청</h2>") +
      '<div class="ver-tabs" role="tablist">' + tabs.join("") + "</div>" +
      '<div class="ver-panels">' + panels.join("") + "</div>" +
      '<p class="design-hint">사진을 누르면 크게 볼 수 있어요. 고칠 부분은 아래 <strong>수정 코멘트</strong>로 남겨 주세요.</p>';
    window.SMD_DESIGN_LABEL = groups[0].label;
  }

  /* ---------------- 발주 내역서 (품목·부가세) ---------------- */
  var ACCOUNT = { bank: "농협은행", no: "351-1321-4350-73", holder: "이선록" };
  var LS_ACCOUNT = "농협은행 351-1321-4350-73 (예금주 이선록)";

  function lineAmount(it) {
    // 수량을 안 적은 품목은 1개로 계산한다. (단가만 넣고 수량은 빈 경우)
    var q = (it && (it.qty === "" || it.qty == null)) ? 1 : (Number(it && it.qty) || 0);
    return Math.round(q * (Number(it && it.price) || 0));
  }
  function totalsOf(o) {
    var items = o.items || [];
    if (typeof o.total === "number" && (o.total > 0 || o.supply > 0)) {
      return { supply: Number(o.supply) || 0, vat: Number(o.vat) || 0, total: Number(o.total) || 0 };
    }
    if (items.length) {
      var s = 0;
      items.forEach(function (it) { s += lineAmount(it); });
      var v = Math.round(s * 0.1);
      return { supply: s, vat: v, total: s + v };
    }
    var amt = Number(o.amount) || 0;
    if (amt > 0) {
      var sup = Math.round(amt / 1.1);
      return { supply: sup, vat: amt - sup, total: amt };
    }
    return { supply: 0, vat: 0, total: 0 };
  }
  function qtyText(it) {
    if (it.qty == null || it.qty === "") return "-";
    var q = typeof it.qty === "number" ? it.qty.toLocaleString("ko-KR") : String(it.qty);
    return q + (it.unit || "");
  }

  function invoiceCss() {
    if (document.getElementById("smdInvCss")) return;
    var st = document.createElement("style");
    st.id = "smdInvCss";
    st.textContent = [
      ".inv-table{width:100%;border-collapse:collapse;font-size:12.5px;table-layout:fixed}",
      ".inv-table th{font-size:11px;color:var(--muted);font-weight:800;text-align:left;padding:0 4px 6px;letter-spacing:.02em}",
      ".inv-table th.num,.inv-table td.num{text-align:right}",
      ".inv-table td{padding:8px 4px;border-top:1px solid #f0ede5;vertical-align:top;word-break:break-all}",
      ".inv-table .it-name{display:block;font-weight:700;font-size:13px;line-height:1.35}",
      ".inv-table .it-spec{display:block;font-size:11px;color:var(--muted);font-weight:400;margin-top:2px}",
      ".inv-sum{margin-top:11px;border-top:1px solid var(--line);padding-top:10px;display:grid;gap:5px;font-size:13px}",
      ".inv-sum .r{display:flex;justify-content:space-between;gap:10px;color:var(--ink-2)}",
      ".inv-sum .r b{color:var(--ink);font-variant-numeric:tabular-nums}",
      ".inv-sum .tot{margin-top:4px;padding-top:8px;border-top:1px dashed var(--line);font-size:15px;font-weight:800;color:var(--ink)}",
      ".inv-sum .tot b{font-size:16px}",
      ".inv-undecided{font-size:13px;font-weight:700;color:var(--warn);background:var(--warn-soft);border:1px solid #f2ddba;border-radius:10px;padding:9px 11px;margin-top:10px}",
      ".inv-paym{margin-top:11px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12.5px;color:var(--ink-2)}",
      ".cmt-lock{font-size:12.5px;font-weight:700;color:#15803d;background:#e8f5ec;border:1px solid #c8e6d3;border-radius:10px;padding:10px 12px;margin:0 0 10px;line-height:1.5}",
      ".cfm-list{display:grid;gap:9px;margin:0 0 12px}",
      ".cfm-list .cfm-check{font-size:13px;font-weight:700}",
      ".cfm-hint{font-size:11.5px;font-weight:700;color:var(--muted,#8a8578);margin:0}",
      ".cfm-hint[hidden]{display:none !important}",
      ".cmt-text:disabled{background:#f4f2ec;color:var(--muted);cursor:not-allowed}",
      "[hidden]{display:none !important}"
    ].join("\n");
    document.head.appendChild(st);
  }

  var PAY_SENTENCE = {
    paid: "입금이 확인되었습니다.",
    pending: "입금 확인 중입니다.",
    unpaid: "아직 입금 전입니다. 아래 계좌로 입금해 주세요.",
    none: "결제 여부를 세문당에서 확인하고 있습니다."
  };

  function invoiceHtml(o) {
    var items = o.items || [];
    var t = totalsOf(o);
    if (!items.length && !t.total) return "";
    invoiceCss();
    var rows = items.map(function (it) {
      var amt = lineAmount(it);
      return "<tr><td><span class=\"it-name\">" + esc(it.name || "") + "</span>" +
        (it.spec ? "<span class=\"it-spec\">" + esc(it.spec) + "</span>" : "") + "</td>" +
        '<td class="num">' + esc(qtyText(it)) + "</td>" +
        '<td class="num">' + (amt ? money(it.price) : "-") + "</td>" +
        '<td class="num">' + (amt ? money(amt) : "-") + "</td></tr>";
    }).join("");
    var st = payState ? payState(o) : "none";
    var sum = t.total
      ? '<div class="inv-sum">' +
        '<div class="r"><span>공급가액</span><b>' + money(t.supply) + "</b></div>" +
        '<div class="r"><span>부가세 (VAT 10%)</span><b>' + money(t.vat) + "</b></div>" +
        '<div class="r tot"><span>총 합계 (VAT 포함)</span><b>' + money(t.total) + "</b></div></div>"
      : '<div class="inv-undecided">금액 미정 — 견적 확정 후 이곳에 표시됩니다.</div>';
    return '<section class="list-box" id="invoiceBox"><h2>🧾 발주 내역서</h2>' +
      '<table class="inv-table"><colgroup><col style="width:44%" /><col style="width:18%" /><col style="width:19%" /><col style="width:19%" /></colgroup>' +
      '<thead><tr><th>품목</th><th class="num">수량</th><th class="num">단가</th><th class="num">금액</th></tr></thead>' +
      "<tbody>" + rows + "</tbody></table>" + sum +
      '<div class="inv-paym"><span class="pay-text ' + st + '">' + PAY_TEXT[st] + "</span><span>· " +
      (PAY_SENTENCE[st] || "") + "</span></div>" +
      '<div class="acct" style="margin-top:11px"><div><div class="bank">' + ACCOUNT.bank + "</div>" +
      '<div class="no">' + ACCOUNT.no + '</div><div class="holder">예금주 ' + ACCOUNT.holder + "</div></div>" +
      '<button type="button" class="copy" data-act="inv-copy">계좌번호 복사</button></div>' +
      "</section>";
  }

  function renderInvoice(o) {
    var html = invoiceHtml(o);
    var cur = document.getElementById("invoiceBox");
    var paySec = document.querySelector("section.pay");
    if (!html) {
      if (cur) cur.parentNode.removeChild(cur);
      if (paySec) paySec.style.display = "";
      return false;
    }
    var box = document.createElement("div");
    box.innerHTML = html;
    var node = box.firstChild;
    if (cur) cur.parentNode.replaceChild(node, cur);
    else {
      // 시안·확정 영역이 맨 위로 올라갔으므로 발주 내역서는 주문 정보·공정 아래(계좌 안내 앞)에 둔다.
      var anchor = paySec || document.getElementById("confirmBox") || document.getElementById("designBox");
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(node, anchor);
    }
    // 발주 내역서에 계좌·결제 상태가 함께 나오므로 맨 아래 계좌 안내는 접는다
    if (paySec) paySec.style.display = "none";
    return true;
  }

  function invoiceTextLines(o) {
    var items = o.items || [];
    var t = totalsOf(o);
    var lines = items.map(function (it, i) {
      var amt = lineAmount(it);
      return (i + 1) + ". " + (it.name || "") + (it.spec ? " (" + it.spec + ")" : "") +
        " · " + qtyText(it) + (amt ? " · " + money(it.price) + " × " + qtyText(it) + " = " + money(amt) : " · 단가 미정");
    });
    lines.push("공급가액: " + (t.total ? money(t.supply) : "미정"));
    lines.push("부가세(10%): " + (t.total ? money(t.vat) : "미정"));
    lines.push("총 합계(VAT 포함): " + (t.total ? money(t.total) : "미정"));
    return lines.join("\n");
  }

  /* ---------------- 입금 확인 요청 ---------------- */
  // 결제 상태가 '결제완료'가 아니면(미결제·입금대기·결제 확인 중) 손님이 입금 사실을
  // 바로 알릴 수 있는 박스를 발주 내역서/계좌 안내 아래에 보여 준다.
  var PAY_REQ_LS = "smd_pay_req_";

  function payReqCss() {
    if (document.getElementById("smdPayReqCss")) return;
    var st = document.createElement("style");
    st.id = "smdPayReqCss";
    st.textContent = [
      ".payreq{background:#fcfbf7}",
      ".payreq-lead{font-size:13px;color:var(--ink-2);margin:0 0 11px;line-height:1.55}",
      ".payreq-label{display:block;font-size:12.5px;font-weight:700;color:var(--ink-2);margin:0 0 6px}",
      ".payreq-label span{font-weight:400;color:var(--muted)}",
      ".payreq-name{width:100%;font:inherit;font-size:14px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:#fff;color:var(--ink);outline:none}",
      ".payreq-name:focus{border-color:var(--accent);box-shadow:0 0 0 3px rgba(15,118,110,.12)}",
      ".payreq-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:10px}",
      ".payreq-row[hidden]{display:none !important}",
      ".btn-payreq{cursor:pointer;font:inherit;font-size:13.5px;font-weight:700;color:#fff;background:var(--accent);border:1px solid var(--accent);border-radius:10px;padding:11px 16px}",
      ".btn-payreq:disabled{opacity:.55;cursor:default}",
      ".payreq-status{font-size:12.5px;font-weight:700;color:var(--ink-2)}",
      ".payreq-banner{font-size:12.5px;font-weight:700;color:#15803d;background:#e8f5ec;border:1px solid #c8e6d3;border-radius:10px;padding:10px 12px;margin:0 0 11px;line-height:1.5}",
      "@media print{.payreq{display:none !important}}"
    ].join("\n");
    document.head.appendChild(st);
  }
  function payReqTotalText(o) {
    var t = totalsOf(o);
    return t.total ? money(t.total) : "금액 미정";
  }
  function payReqBannerText(req) {
    return "✅ 입금 확인 요청 완료 (" + req.at + ") · 사장님 확인 후 결제완료로 반영됩니다.";
  }
  function payReqPayload(o, at, name) {
    var items = o.items || [];
    var totalText = payReqTotalText(o);
    return {
      "_subject": "[세문당 입금확인 요청] " + (o.client || "") + " · " + (o.title || "") + " (" + totalText + ")",
      "구분": "입금 확인 요청",
      "업체명": o.client || "",
      "품목": items.map(function (it) { return it.name + (it.spec ? " (" + it.spec + ")" : ""); }).join(" / ") || o.title || "",
      "수량": items.map(function (it) { return qtyText(it); }).join(" / ") || o.qty || "",
      "품목내역": invoiceTextLines(o),
      "총액(VAT 포함)": totalText,
      "입금자명": name || "(미입력·주문 업체명 동일)",
      "요청시각": at,
      "결제상태": o.payment || "",
      "손님페이지": location.href,
      "_template": "table",
      "_captcha": "false"
    };
  }
  function payReqCopyText(o, at, name) {
    var p = payReqPayload(o, at, name);
    return "[세문당 입금확인 요청]\n" +
      "업체명: " + p["업체명"] + "\n" +
      "품목: " + p["품목"] + "\n" +
      "품목내역: " + p["품목내역"] + "\n" +
      "총액(VAT 포함): " + p["총액(VAT 포함)"] + "\n" +
      "입금자명: " + p["입금자명"] + "\n" +
      "요청시각: " + p["요청시각"] + "\n" +
      "손님페이지: " + p["손님페이지"];
  }

  function renderPayReq(o) {
    var st = payState(o);
    var box = document.getElementById("payReqBox");
    if (st === "paid") {
      if (box && box.parentNode) box.parentNode.removeChild(box);
      return;
    }
    payReqCss();
    // 발주 내역서(계좌 안내 포함)가 있으면 그 아래, 없으면 맨 아래 계좌 안내 아래에 둔다.
    var anchor = document.getElementById("invoiceBox") || document.querySelector("section.pay");
    if (!box) {
      box = document.createElement("section");
      box.className = "list-box payreq";
      box.id = "payReqBox";
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(box, anchor.nextSibling);
      else {
        var art = document.querySelector("article.ticket") || document.querySelector("article");
        if (art) art.appendChild(box);
      }
    } else if (anchor && anchor.parentNode && anchor.nextSibling !== box) {
      anchor.parentNode.insertBefore(box, anchor.nextSibling);
    }

    var LS = PAY_REQ_LS + o.slug;
    var req = lsGet(LS, null);
    var totalText = payReqTotalText(o);
    var hasReq = !!(req && req.at);
    box.innerHTML =
      "<h2>💸 입금 확인 요청</h2>" +
      '<p class="payreq-lead">입금하셨다면 아래 버튼을 눌러 주세요. 확인 요청이 세문당으로 바로 전달되고, 사장님이 확인하면 이 화면의 결제 상태가 \'결제완료\'로 바뀝니다.</p>' +
      '<div class="payreq-banner" id="payReqBanner"' + (hasReq ? "" : " hidden") + ">" + (hasReq ? esc(payReqBannerText(req)) : "") + "</div>" +
      '<div id="payReqForm"' + (hasReq ? " hidden" : "") + ">" +
      '<label class="payreq-label" for="payReqName">입금자명 <span>— 통장에 찍히는 이름이 다를 때만 적어 주세요</span></label>' +
      '<input type="text" class="payreq-name" id="payReqName" maxlength="30" autocomplete="name" placeholder="입금자명 (다를 경우 입력)" value="' + esc((req && req.name) || "") + '" />' +
      '<div class="payreq-row">' +
      '<button type="button" class="btn-payreq" id="payReqBtn">💸 입금했어요 · 확인 요청</button>' +
      '<span class="payreq-status" id="payReqStatus">요청 금액: ' + esc(totalText) + " (VAT 포함)</span>" +
      "</div></div>" +
      '<div class="cmt-msg" id="payReqMsg" role="status" aria-live="polite"></div>' +
      '<div class="payreq-row" id="payReqFallback" hidden>' +
      '<button type="button" class="btn-ghost" id="payReqRetry">📨 확인 요청 다시 보내기</button>' +
      '<button type="button" class="btn-ghost" id="payReqCopy">📋 요청 내용 복사</button>' +
      "</div>" +
      '<p class="cmt-note">요청 시각과 입금자명은 이 브라우저에만 저장되고, 확인 요청 내용은 메일로 세문당에 전달됩니다.</p>';

    var banner = box.querySelector("#payReqBanner");
    var form = box.querySelector("#payReqForm");
    var nameEl = box.querySelector("#payReqName");
    var btn = box.querySelector("#payReqBtn");
    var msgEl = box.querySelector("#payReqMsg");
    var fb = box.querySelector("#payReqFallback");
    var retryBtn = box.querySelector("#payReqRetry");
    var copyBtn = box.querySelector("#payReqCopy");
    var sending = false;

    function showMsg(text, kind) {
      msgEl.textContent = text;
      msgEl.className = "cmt-msg on " + kind;
    }
    function showBanner(text) {
      banner.textContent = text;
      banner.hidden = false;
      form.hidden = true;
    }
    function send() {
      if (sending || !req || !req.at) return;
      sending = true;
      btn.disabled = true;
      var label = btn.textContent;
      btn.textContent = "요청 보내는 중…";
      showMsg("입금 확인 요청을 세문당으로 보내는 중입니다…", "info");
      postEmail(payReqPayload(o, req.at, req.name)).then(function (ok) {
        sending = false;
        btn.disabled = false;
        btn.textContent = label;
        if (ok) {
          req.sentAt = stamp();
          lsSet(LS, req);
          showBanner(payReqBannerText(req));
          showMsg("✅ 입금 확인 요청을 세문당에 보냈습니다. 사장님이 입금을 확인하면 결제완료로 반영됩니다.", "ok");
          fb.hidden = true;
        } else {
          showBanner(payReqBannerText(req) + " · 메일 미전송");
          showMsg("요청은 저장됐지만 메일 발송에 실패했습니다. [📨 확인 요청 다시 보내기]를 누르거나 [📋 요청 내용 복사]로 카톡·문자에 붙여 보내 주세요.", "err");
          fb.hidden = false;
          retryBtn.hidden = false;
        }
      });
    }

    if (hasReq) {
      if (req.sentAt) {
        showBanner(payReqBannerText(req));
      } else {
        showBanner(payReqBannerText(req) + " · 메일 미전송");
        showMsg("요청은 저장되어 있지만 메일 전송이 확인되지 않았습니다. [📨 확인 요청 다시 보내기]를 누르거나 [📋 요청 내용 복사]로 카톡·문자에 붙여 보내 주세요.", "err");
        fb.hidden = false;
        retryBtn.hidden = false;
      }
    }

    btn.addEventListener("click", function () {
      if (sending) return;
      req = { at: stamp(), name: (nameEl.value || "").trim().slice(0, 30), sentAt: "" };
      lsSet(LS, req);
      send();
    });
    retryBtn.addEventListener("click", function () {
      if (sending || !req || !req.at) return;
      send();
    });
    copyBtn.addEventListener("click", function () {
      var at = (req && req.at) || stamp();
      var name = (nameEl.value || (req && req.name) || "").trim();
      copyText(payReqCopyText(o, at, name), function () {
        showMsg("📋 요청 내용을 복사했어요. 카톡·문자로 세문당(smd3333@naver.com)에 붙여 보내 주세요.", "ok");
      });
    });
  }

  /* ---------------- 시안 확정 후 수정 코멘트 잠금 ---------------- */
  var CMT_LOCK_TEXT = "✅ 시안이 최종 확정되어 추가 수정 코멘트를 남길 수 없습니다.";

  function lockComments() {
    var box = document.getElementById("commentBox");
    var ta = document.getElementById("cmtText");
    var sendBtn = document.getElementById("cmtSend");
    var copyBtn = document.getElementById("cmtCopy");
    if (!box && !ta && !sendBtn) return;
    if (ta) {
      ta.disabled = true;
      ta.setAttribute("aria-disabled", "true");
    }
    [sendBtn, copyBtn].forEach(function (b) {
      if (!b) return;
      b.disabled = true;
      b.setAttribute("aria-disabled", "true");
    });
    var lead = box ? box.querySelector(".cmt-lead") : null;
    if (lead) lead.hidden = true;
    var note = document.getElementById("cmtLockNote");
    if (!note && box) {
      note = document.createElement("p");
      note.className = "cmt-lock";
      note.id = "cmtLockNote";
      box.insertBefore(note, lead || ta || null);
    }
    if (note) {
      note.textContent = CMT_LOCK_TEXT;
      note.hidden = false;
    }
    if (ta) ta.placeholder = CMT_LOCK_TEXT;
  }

  /* ---------------- 최종 확정 (누르면 바로 메일 발송) ---------------- */
  var ENDPOINT = "https://formsubmit.co/ajax/smd3333@naver.com";

  function postEmail(payload) {
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 15000);
    return fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify(payload),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        return !!(r.ok && String(d.success) !== "false");
      });
    }).catch(function () { return false; }).then(function (ok) {
      clearTimeout(timer);
      return ok;
    });
  }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function stamp() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) +
      " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }
  function lsGet(k, fb) {
    try { var v = window.localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch (e) { return fb; }
  }
  function lsSet(k, v) {
    try { window.localStorage.setItem(k, JSON.stringify(v)); } catch (e) {}
  }
  function copyText(text, done) {
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.top = "-1000px";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch (e) {}
      document.body.removeChild(ta);
      done();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else fallback();
  }

  function confirmPayload(o, at, version) {
    var t = totalsOf(o);
    var items = o.items || [];
    return {
      "_subject": "[세문당 발주 확정] " + (o.client || "") + " · " + (o.title || ""),
      "구분": "시안·발주 최종 확정",
      "업체명": o.client || "",
      "품목": items.map(function (it) { return it.name + (it.spec ? " (" + it.spec + ")" : ""); }).join(" / ") || o.title || "",
      "수량": items.map(function (it) { return qtyText(it); }).join(" / ") || o.qty || "",
      "품목내역": invoiceTextLines(o),
      "공급가액": t.total ? money(t.supply) : "미정",
      "부가세": t.total ? money(t.vat) : "미정",
      "총합계": t.total ? money(t.total) : "미정",
      "결제상태": o.payment || "",
      "시안버전": version || "",
      "확정시각": at,
      "확인링크": location.href,
      "고지동의": "시안 확정 후 오탈자·수정 및 변동 사항으로 인한 무상 재작업 불가, 재작업 시 추가 제작 비용 청구에 동의함",
      "_template": "table",
      "_captcha": "false"
    };
  }

  function renderConfirm(o) {
    var box = document.getElementById("confirmBox");
    if (!box) return;
    var LS = "smd_design_confirm_" + o.slug;
    var cfm = lsGet(LS, null);
    var t = totalsOf(o);
    var summary = "발주 내역: 총 " + (t.total ? money(t.total) : "금액 미정") + " · " + (PAY_TEXT[payState(o)] || o.payment || "-") +
      " · 확정 내용은 세문당(smd3333@naver.com)으로 바로 메일 발송됩니다.";
    box.innerHTML =
      "<h2>✅ 시안 · 발주 최종 확정</h2>" +
      '<div class="cfm-warn"><div class="cfm-warn-t">⚠️ 시안 확정 후 유의사항</div>' +
      '<div class="cfm-warn-b">시안 확정 후 오탈자·수정 및 변동 사항으로 인한 무상 재작업은 불가능하며, 재작업 시 추가 제작 비용이 청구됩니다.</div></div>' +
      '<div class="cfm-inv" style="font-size:12.5px;color:var(--ink-2);background:#fcfbf7;border:1px solid var(--line);border-radius:10px;padding:9px 11px;margin:0 0 12px;line-height:1.5">' +
      esc(summary) + "</div>" +
      '<div class="cfm-list" id="cfmList">' +
      '<label class="cfm-check"><input type="checkbox" id="cfmChk1" /><span>1. 오탈자·수량·규격(사이즈)을 모두 확인했습니다.</span></label>' +
      '<label class="cfm-check"><input type="checkbox" id="cfmChk2" /><span>2. 연락처·주소·계좌번호 등 표기 내용을 확인했습니다.</span></label>' +
      '<p class="cfm-hint" id="cfmHint">두 항목을 모두 확인하면 확정 버튼이 활성화됩니다.</p>' +
      "</div>" +
      '<div class="cfm-row"><button type="button" class="btn-confirm" id="cfmBtn" disabled>✅ 시안·발주 최종 확정하기</button>' +
      '<span class="cfm-status" id="cfmStatus">아직 확정하지 않았습니다.</span></div>' +
      '<div class="cmt-msg" id="cfmMsg" role="status" aria-live="polite"></div>' +
      '<div class="cfm-row" id="cfmFallback" hidden>' +
      '<button type="button" class="btn-ghost" id="cfmRetry">📨 확정 메일 다시 보내기</button>' +
      '<button type="button" class="btn-ghost" id="cfmCopy">📋 확정 내용 복사</button></div>' +
      '<p class="cmt-note">확정 시각은 이 브라우저에만 저장되고, 확정 내용은 메일로 세문당에 전달됩니다.</p>';

    var chk1 = document.getElementById("cfmChk1");
    var chk2 = document.getElementById("cfmChk2");
    var cfmList = document.getElementById("cfmList");
    var cfmHint = document.getElementById("cfmHint");
    var btn = document.getElementById("cfmBtn");
    var statusEl = document.getElementById("cfmStatus");
    var msgEl = document.getElementById("cfmMsg");
    var fb = document.getElementById("cfmFallback");
    var retryBtn = document.getElementById("cfmRetry");
    var copyBtn = document.getElementById("cfmCopy");
    var sending = false;
    /* 필수 확인 체크리스트 2개를 모두 체크해야 확정 버튼이 열린다 */
    function allChecked() { return !!(chk1 && chk2 && chk1.checked && chk2.checked); }
    function syncChecks() {
      btn.disabled = !allChecked();
      if (cfmHint) cfmHint.hidden = allChecked();
    }

    function msg(text, kind) {
      msgEl.textContent = text;
      msgEl.className = "cmt-msg on " + kind;
    }
    function showConfirmed(extra) {
      statusEl.textContent = "✅ 확정 완료 · " + cfm.at + "";
      statusEl.className = "cfm-status done";
      if (cfmList) cfmList.hidden = true;   // 확정된 건은 체크리스트 대신 완료 배너 + 잠긴 코멘트
      btn.hidden = true;
      btn.disabled = true;
      if (extra) msg(extra.text, extra.kind);
      fb.hidden = !(extra && extra.kind === "err");
      lockComments();
    }
    function send(at, version) {
      if (sending) return;
      sending = true;
      btn.disabled = true;
      var label = btn.textContent;
      btn.textContent = "확정 메일 보내는 중…";
      msg("확정 내용을 세문당으로 보내는 중입니다…", "info");
      postEmail(confirmPayload(o, at, version)).then(function (ok) {
        sending = false;
        btn.textContent = label;
        if (ok) {
          cfm.sentAt = stamp();
          lsSet(LS, cfm);
          showConfirmed({ text: "✅ 확정 완료! 발주서가 세문당(smd3333@naver.com)으로 발송되었습니다. 담당자가 확인 후 연락드립니다.", kind: "ok" });
        } else {
          btn.hidden = true;
          lsSet(LS, cfm);
          statusEl.textContent = "✅ 확정 완료 · " + cfm.at;
          statusEl.className = "cfm-status done";
          if (cfmList) cfmList.hidden = true;
          msg("확정은 저장됐지만 메일 발송에 실패했습니다. [📨 확정 메일 다시 보내기]를 누르거나 [📋 확정 내용 복사]로 카톡·문자에 붙여 보내 주세요.", "err");
          fb.hidden = false;
          lockComments();
        }
      });
    }

    if (cfm && cfm.at) {
      showConfirmed(cfm.sentAt ? { text: "✅ 확정 완료 · " + cfm.at + "에 확정하고 메일을 보냈습니다.", kind: "ok" } : null);
      if (cfm.sentAt) retryBtn.hidden = true;
      else {
        fb.hidden = false;
        retryBtn.hidden = false;
        statusEl.textContent = "✅ 확정 완료 · " + cfm.at + " · 메일 미전송";
        msg("확정은 저장되어 있습니다. 확정 내용을 세문당에 보내려면 [📨 확정 메일 다시 보내기]를 눌러 주세요.", "info");
      }
    } else {
      [chk1, chk2].forEach(function (c) {
        if (!c) return;
        c.addEventListener("change", syncChecks);
      });
      btn.addEventListener("click", function () {
        if (!allChecked() || sending) return;
        cfm = { at: stamp(), version: window.SMD_DESIGN_LABEL || "시안", sentAt: "" };
        lsSet(LS, cfm);
        lockComments();
        send(cfm.at, cfm.version);
      });
    }

    retryBtn.addEventListener("click", function () {
      if (!cfm) return;
      retryBtn.disabled = true;
      msg("확정 메일을 다시 보내는 중입니다…", "info");
      postEmail(confirmPayload(o, cfm.at, cfm.version)).then(function (ok) {
        retryBtn.disabled = false;
        if (ok) {
          cfm.sentAt = stamp();
          lsSet(LS, cfm);
          fb.hidden = true;
          showConfirmed({ text: "✅ 확정 메일을 보냈습니다.", kind: "ok" });
        } else {
          msg("다시 보내도 실패했습니다. [📋 확정 내용 복사]로 카톡·문자에 붙여 보내 주세요.", "err");
        }
      });
    });

    copyBtn.addEventListener("click", function () {
      var p = confirmPayload(o, (cfm && cfm.at) || stamp(), (cfm && cfm.version) || window.SMD_DESIGN_LABEL || "시안");
      var text = "[세문당 발주 확정]\n" + "업체명: " + p["업체명"] + "\n" + p["품목내역"] +
        "\n결제상태: " + p["결제상태"] + "\n시안버전: " + p["시안버전"] + "\n확정시각: " + p["확정시각"] +
        "\n고지동의: " + p["고지동의"] + "\n확인링크: " + p["확인링크"];
      copyText(text, function () {
        msg("📋 확정 내용을 복사했어요. 카톡·문자로 smd3333@naver.com 또는 세문당에 보내 주세요.", "ok");
      });
    });
  }

  /* ---------------- 화면 반영 ---------------- */
  function applyOrder(o, stages) {
    invoiceCss();
    var labels = stages && stages.length === 5 ? stages : STAGE_LABELS;
    var stage = Math.max(0, Math.min(4, Number(o.stage) || 0));

    /* 진행 단계 막대 */
    var steps = document.querySelectorAll(".steps li");
    for (var i = 0; i < steps.length; i++) {
      var li = steps[i];
      li.classList.remove("done", "current", "pending");
      if (i < stage) li.classList.add("done");
      else if (i === stage) li.classList.add("current");
      var dot = li.querySelector(".dot");
      if (dot) dot.textContent = i < stage ? "✓" : String(i + 1);
      var lb = li.querySelector(".lb");
      if (lb && labels[i]) lb.textContent = labels[i];
      var sub = li.querySelector(".sub");
      if (i === stage && stage === 1) {
        if (!sub && lb) {
          sub = document.createElement("span");
          sub.className = "sub";
          lb.parentNode.appendChild(sub);
        }
        if (sub) sub.textContent = "대기";
      } else if (sub) {
        sub.parentNode.removeChild(sub);
      }
    }
    var fill = document.querySelector(".steps .fill");
    if (fill) fill.style.width = (stage / 4 * 80).toFixed(1) + "%";

    /* 상태 칩 + 설명 */
    var chip = document.querySelector(".state-row .chip:not(.pay)");
    if (chip) {
      var pulse = chip.querySelector(".pulse");
      chip.textContent = "";
      if (pulse) chip.appendChild(pulse);
      chip.appendChild(document.createTextNode(STAGE_TEXT[stage]));
    }
    var note = document.querySelector(".state-note");
    if (note) note.textContent = STAGE_NOTE[stage];

    /* 결제 배지 */
    var st = payState(o);
    var payChip = document.querySelector(".chip.pay");
    if (payChip) {
      payChip.className = "chip pay " + st;
      var p2 = payChip.querySelector(".pulse");
      payChip.textContent = "";
      if (p2) payChip.appendChild(p2);
      payChip.appendChild(document.createTextNode(PAY_TEXT[st]));
    }

    /* 주문 정보 표 */
    var kv = document.querySelector(".kv");
    if (kv) {
      function setRow(label, html) {
        var dts = kv.querySelectorAll("dt");
        for (var k = 0; k < dts.length; k++) {
          if (dts[k].textContent.trim() === label) {
            var dd = dts[k].nextElementSibling;
            if (dd && html != null) dd.innerHTML = html;
            return;
          }
        }
      }
      if (o.title) {
        var h1 = document.querySelector(".ticket-head h1");
        if (h1) h1.textContent = o.title;
        setRow("품목", "<strong>" + esc(o.title) + "</strong>");
      }
      if (o.honorific) {
        var who = document.querySelector(".who");
        if (who) who.textContent = o.honorific;
      }
      if (o.spec) setRow("규격", esc(o.spec));
      if (o.qty !== undefined) setRow("수량", esc(o.qty || "-"));
      if (o.due !== undefined) setRow("납품 예정", "<strong>" + esc(fmtDue(o.due)) + "</strong>");
      if (o.shipMethod !== undefined) setRow("수령 방법", esc(o.shipMethod || "협의 중"));
      setRow("결제 상태", '<span class="pay-text ' + st + '">' + PAY_TEXT[st] + "</span>" +
        (money(o.amount) ? " · " + money(o.amount) : ""));

      /* 송장번호 + 🚚 배송조회 · 📋 복사 (송장이 없으면 버튼 없이 안내 문구) */
      trackCss();
      var tkHtml = trackCellHtml(o, stage);
      var oldTk = kv.querySelector('dt[data-sm="tracking"]');
      if (!oldTk) {
        var ref = null, dts2 = kv.querySelectorAll("dt");
        for (var m = 0; m < dts2.length; m++) if (dts2[m].textContent.trim() === "결제 상태") ref = dts2[m];
        var dt = document.createElement("dt");
        dt.setAttribute("data-sm", "tracking");
        dt.textContent = "송장번호";
        var dd = document.createElement("dd");
        dd.setAttribute("data-sm", "tracking");
        dd.innerHTML = tkHtml;
        if (ref) { kv.insertBefore(dt, ref); ref.parentNode.insertBefore(dd, ref); }
        else { kv.appendChild(dt); kv.appendChild(dd); }
      } else {
        var ddOld = oldTk.nextElementSibling;
        if (ddOld) ddOld.innerHTML = tkHtml;
      }
    }

    /* 고객 안내 문구 (없으면 정적 문구 유지) */
    var noteEl = document.querySelector(".grid .note");
    if (noteEl && o.note) noteEl.textContent = o.note;

    /* 계좌 안내 제목·문구 */
    var payH2 = document.querySelector(".pay h2");
    if (payH2) payH2.textContent = PAY_HEAD[st];
    var hint = document.querySelector(".pay .hint");
    if (hint) hint.textContent = payHint(o, st);

    /* 시안 사진 */
    renderDesigns(document.getElementById("designBox"), o.designs);

    /* 발주 내역서 · 최종 확정(누르면 바로 메일) · 입금 확인 요청 */
    renderInvoice(o);
    renderConfirm(o);
    renderPayReq(o);

    /* 안내 기준 시각 */
    var spans = document.querySelectorAll("footer span");
    for (var s = 0; s < spans.length; s++) {
      if (spans[s].textContent.indexOf("안내 기준") === 0 && o.updatedAt) {
        var d = new Date(o.updatedAt);
        if (!isNaN(d)) {
          spans[s].textContent = "안내 기준 " + d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) +
            " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
        }
      }
    }
  }

    /* 시안 사진 클릭 → 라이트박스 (동적 추가분까지 처리) */
  /* 발주 내역서 계좌 복사 */
  document.addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest('[data-act="inv-copy"]') : null;
    if (!b) return;
    copyText(LS_ACCOUNT, function () {
      b.textContent = "복사 완료";
      setTimeout(function () { b.textContent = "계좌번호 복사"; }, 1800);
    });
  }, true);

  /* 송장번호 숫자 복사 */
  document.addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest('[data-act="trk-copy"]') : null;
    if (!b) return;
    var no = b.getAttribute("data-no") || "";
    if (!no) return;
    copyText(no, function () {
      b.textContent = "복사 완료";
      setTimeout(function () { b.textContent = "📋 복사"; }, 1800);
    });
  }, true);

  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!window.SMD_LIVE) return;
    while (t && t !== document.body && !(t.classList && t.classList.contains("shot"))) t = t.parentNode;
    if (!t || t === document.body || !t.classList.contains("shot")) return;
    e.preventDefault();
    var panel = t.parentNode;
    while (panel && !(panel.classList && panel.classList.contains("ver-panel"))) panel = panel.parentNode;
    lbList = panel ? Array.prototype.slice.call(panel.querySelectorAll(".shot")) : [t];
    buildLb();
    showLb(Math.max(0, lbList.indexOf(t)));
  }, true);
  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!window.SMD_LIVE) return;
    if (!t || !t.classList || !t.classList.contains("ver-tab")) return;
    var tabs = document.querySelectorAll(".ver-tab");
    var panels = document.querySelectorAll(".ver-panel");
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i] === t;
      tabs[i].classList.toggle("is-on", on);
      tabs[i].setAttribute("aria-selected", on ? "true" : "false");
    }
    for (var j = 0; j < panels.length; j++) {
      panels[j].classList.toggle("is-on", panels[j].getAttribute("data-ver") === t.getAttribute("data-ver"));
    }
    window.SMD_DESIGN_LABEL = t.getAttribute("data-label") || "";
  }, true);

  fetch("../data/orders.json?t=" + Date.now(), { cache: "no-store" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      if (!data || !data.orders) return;
      var found = null;
      for (var i = 0; i < data.orders.length; i++) {
        if (data.orders[i].slug === SLUG) { found = data.orders[i]; break; }
      }
      if (found) {
        window.SMD_LIVE = true;
        window.SMD_ORDER = found;
        applyOrder(found, data.stages);
      }
    })
    .catch(function () { /* 오프라인이면 정적 내용 그대로 */ });
})();
