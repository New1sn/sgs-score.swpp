(function () {
  "use strict";

  // ---------------------------------------------------------------
  // เกณฑ์ มส.: เวลาเรียนต้องไม่น้อยกว่าร้อยละ 80 ของเวลาเรียนทั้งหมดในรายวิชา
  // (หลักสูตรแกนกลางการศึกษาขั้นพื้นฐาน พ.ศ. 2551 — เกณฑ์การวัดและประเมินผล)
  // ---------------------------------------------------------------
  // ขาด ≤ 20% = มีสิทธิ์สอบ · ขาด > 20% แต่ ≤ 40% = มส. ต้องเรียนเพิ่ม · ขาด > 40% = มส. พิจารณาเรียนซ้ำ
  var MIN_PERCENT = 80;
  var MS_LIMIT = 20;           // ขาดเกินร้อยละนี้ = มส.
  var REPEAT_LIMIT = 40;       // ขาดเกินร้อยละนี้ = พิจารณาเรียนซ้ำ
  var DEFAULT_WEEKS = 20;
  var NEAR_RATIO = 0.75;       // ขาดไปแล้ว ≥ 3/4 ของคาบที่ขาดได้ = ใกล้ มส.
  var EPS = 1e-9;
  var DRAFT_KEY = "sgs-attendance-draft-v1";

  var INFO = [
    { key: "room", label: "ห้อง", cls: "w-room" },
    { key: "no", label: "เลขที่", cls: "w-no" },
    { key: "sid", label: "เลขประจำตัว", cls: "w-sid" },
    { key: "prefix", label: "คำนำหน้า", cls: "w-prefix" },
    { key: "fname", label: "ชื่อ", cls: "w-name" },
    { key: "lname", label: "นามสกุล", cls: "w-name" }
  ];
  var NCOLS = INFO.length + 1;   // ข้อมูลนักเรียน + คาบที่ขาด

  var STATUS_TEXT = { ok: "ผ่าน", near: "ใกล้ มส.", extra: "มส. · เรียนเพิ่ม", repeat: "มส. · เรียนซ้ำ", invalid: "ข้อมูลผิด" };
  var ACTION_TEXT = { ok: "มีสิทธิ์สอบ", near: "มีสิทธิ์สอบ (ใกล้ มส.)", extra: "ต้องเรียนเพิ่ม", repeat: "พิจารณาเรียนซ้ำ", invalid: "" };
  var ORDER = ["repeat", "extra", "near", "ok", "invalid"];
  function isMs(st) { return st === "extra" || st === "repeat"; }

  var state = { subject: "", perWeek: "", weeks: "", totalPeriods: "", rows: [], filter: "all", room: "all" };

  var $ = function (id) { return document.getElementById(id); };

  function emptyRow() { return { room: "", no: "", sid: "", prefix: "", fname: "", lname: "", absent: "" }; }
  function cellGet(row, c) { return c < INFO.length ? row[INFO[c].key] : row.absent; }
  function cellSet(row, c, v) { if (c < INFO.length) row[INFO[c].key] = v; else row.absent = v; }

  function rowHasData(r) {
    return INFO.some(function (f) { return String(r[f.key]).trim() !== ""; }) || String(r.absent).trim() !== "";
  }

  function toNum(v) {
    v = String(v == null ? "" : v).trim().replace(",", ".");
    return v === "" ? NaN : Number(v);
  }

  // ---------------------------------------------------------------
  // บันทึกร่าง (เฉพาะในเบราว์เซอร์นี้)
  // ---------------------------------------------------------------
  function saveDraft() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        subject: state.subject, perWeek: state.perWeek, weeks: state.weeks, totalPeriods: state.totalPeriods, rows: state.rows
      }));
    } catch (e) { /* ignore */ }
  }
  function normalizeRow(r) {
    var row = emptyRow();
    INFO.forEach(function (f) { row[f.key] = r && r[f.key] != null ? String(r[f.key]) : ""; });
    row.absent = r && r.absent != null ? String(r.absent) : "";
    return row;
  }
  function loadDraft() {
    try {
      var d = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
      if (d && Array.isArray(d.rows)) {
        state.subject = d.subject || "";
        state.perWeek = d.perWeek || "";
        state.weeks = d.weeks || "";
        state.totalPeriods = d.totalPeriods || d.totalHours || "";
        state.rows = d.rows.map(normalizeRow);
      }
    } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------
  // คำนวณ
  // ---------------------------------------------------------------
  function totalPeriods() {
    var t = toNum(state.totalPeriods);
    return isFinite(t) && t > 0 ? t : null;
  }

  /** ผลของนักเรียน 1 คน: { status, absent, attended, percent, absentPct, left } */
  function evaluate(row, T) {
    var raw = String(row.absent).trim();
    var a = raw === "" ? 0 : toNum(raw);
    if (T === null) return { status: null };
    if (!isFinite(a) || a < 0) return { status: "invalid", note: "จำนวนคาบที่ขาดต้องเป็นตัวเลข 0 ขึ้นไป" };
    if (a > T + EPS) return { status: "invalid", note: "ขาดมากกว่าคาบเรียนทั้งภาค (" + fmt(T) + " คาบ)" };
    var maxAbsent = T * MS_LIMIT / 100;
    var repeatAbsent = T * REPEAT_LIMIT / 100;
    var status = a > repeatAbsent + EPS ? "repeat"
      : a > maxAbsent + EPS ? "extra"
      : a > 0 && a >= maxAbsent * NEAR_RATIO - EPS ? "near" : "ok";
    return { status: status, absent: a, attended: T - a, percent: (T - a) / T * 100, absentPct: a / T * 100, left: maxAbsent - a };
  }

  // ---------------------------------------------------------------
  // ข้อมูลรายวิชา + เกณฑ์
  // ---------------------------------------------------------------
  function renderRule() {
    var T = totalPeriods();
    if (T === null) {
      $("rule").innerHTML = '<span class="muted">กรอกคาบต่อสัปดาห์หรือคาบเรียนทั้งภาคก่อน โปรแกรมจึงจะคำนวณได้</span>';
      return;
    }
    var maxAbsent = T * MS_LIMIT / 100;
    var repeatAbsent = T * REPEAT_LIMIT / 100;
    $("rule").innerHTML =
      '<div class="rule-item"><span>คาบเรียนทั้งภาค</span><b>' + fmt(T) + "</b><em>คาบ · ต้องมาเรียน ≥ " + fmt(T - maxAbsent) + " คาบ (" + MIN_PERCENT + "%)</em></div>" +
      '<div class="rule-item okk"><span>มีสิทธิ์สอบ — ขาดไม่เกิน ' + MS_LIMIT + "%</span><b>0–" + fmt(maxAbsent) + "</b><em>คาบ</em></div>" +
      '<div class="rule-item warn"><span>มส. ต้องเรียนเพิ่ม — ขาดเกิน ' + MS_LIMIT + "% ถึง " + REPEAT_LIMIT + "%</span><b>" + rangeText(maxAbsent, repeatAbsent) + "</b><em>คาบ</em></div>" +
      '<div class="rule-item bad"><span>มส. พิจารณาเรียนซ้ำ — ขาดเกิน ' + REPEAT_LIMIT + "%</span><b>&gt; " + fmt(repeatAbsent) + "</b><em>คาบ</em></div>";
  }

  /** ช่วงคาบ "เกิน a ถึง b" — ถ้าคาบเป็นจำนวนเต็มแสดงเป็น (a+1)–b */
  function rangeText(a, b) {
    if (Number.isInteger(a) && Number.isInteger(b)) return a + 1 > b ? "–" : (a + 1 === b ? String(b) : (a + 1) + "–" + b);
    return "&gt; " + fmt(a) + " ถึง " + fmt(b);
  }

  // ---------------------------------------------------------------
  // ตารางกรอก
  // ---------------------------------------------------------------
  function renderGrid() {
    var head = "<thead><tr><th class=\"idx\">#</th>" +
      INFO.map(function (f) { return '<th class="' + f.cls + '">' + f.label + "</th>"; }).join("") +
      '<th class="w-score">คาบที่ขาด</th><th class="w-score">% ที่ขาด</th><th class="w-status">ผล</th><th></th></tr></thead>';

    var body = state.rows.map(function (r, ri) {
      var cells = "";
      for (var c = 0; c < NCOLS; c++) {
        var isNum = c >= INFO.length;
        cells += "<td><input data-r=\"" + ri + "\" data-c=\"" + c + "\"" +
          (isNum ? ' inputmode="decimal" class="score"' : "") +
          ' value="' + escapeHtml(cellGet(r, c)) + '" aria-label="' +
          (isNum ? "คาบที่ขาด" : INFO[c].label) + " แถว " + (ri + 1) + '"></td>';
      }
      return "<tr><td class=\"idx\">" + (ri + 1) + "</td>" + cells +
        '<td class="total" data-pct="' + ri + '"></td><td class="st-cell" data-st="' + ri + '"></td>' +
        '<td><button class="del" data-del="' + ri + '" title="ลบแถว" aria-label="ลบแถว ' + (ri + 1) + '">×</button></td></tr>';
    }).join("");

    $("grid").innerHTML = head + "<tbody>" + body + "</tbody>";
    refreshAll();
  }

  /** อัปเดตผลในแถว โดยไม่ render ใหม่ทั้งตาราง (ไม่เสีย focus) */
  function refreshRow(ri, T) {
    var r = state.rows[ri];
    var input = document.querySelector('input[data-r="' + ri + '"][data-c="' + INFO.length + '"]');
    var pct = document.querySelector('[data-pct="' + ri + '"]');
    var st = document.querySelector('[data-st="' + ri + '"]');
    var res = rowHasData(r) ? evaluate(r, T) : { status: null };
    if (input) input.classList.toggle("bad", res.status === "invalid");
    if (pct) pct.textContent = res.absentPct != null ? fmt(res.absentPct) + "%" : "";
    if (st) st.innerHTML = res.status ? '<span class="badge st-' + res.status + '" title="' + escapeHtml(res.note || "") + '">' + STATUS_TEXT[res.status] + "</span>" : "";
  }

  function refreshAll() {
    var T = totalPeriods();
    for (var i = 0; i < state.rows.length; i++) refreshRow(i, T);
    var n = state.rows.filter(rowHasData).length;
    $("gridInfo").textContent = "มีข้อมูล " + n + " คน";
    renderRule();
    renderResults();
  }

  function onGridInput(e) {
    var el = e.target;
    if (el.dataset.r === undefined) return;
    cellSet(state.rows[+el.dataset.r], +el.dataset.c, el.value);
    refreshAll();
    saveDraft();
  }

  /** วางข้อมูลหลายช่องจาก Excel (คั่นด้วย tab / ขึ้นบรรทัดใหม่) */
  function onGridPaste(e) {
    var el = e.target;
    if (el.dataset.r === undefined) return;
    var text = (e.clipboardData || window.clipboardData).getData("text");
    if (!/[\t\n]/.test(text.replace(/\r?\n$/, ""))) return;
    e.preventDefault();
    var lines = text.replace(/\r/g, "").replace(/\n$/, "").split("\n");
    var r0 = +el.dataset.r, c0 = +el.dataset.c;
    while (state.rows.length < r0 + lines.length) state.rows.push(emptyRow());
    lines.forEach(function (line, i) {
      line.split("\t").forEach(function (v, j) {
        if (c0 + j < NCOLS) cellSet(state.rows[r0 + i], c0 + j, v.trim());
      });
    });
    renderGrid();
    saveDraft();
  }

  function onGridKey(e) {
    var el = e.target;
    if (el.dataset.r === undefined) return;
    var ri = +el.dataset.r, c = +el.dataset.c, next = null;
    if (e.key === "Enter" || (e.key === "ArrowDown" && el.classList.contains("score"))) next = [ri + 1, c];
    else if (e.key === "ArrowUp" && el.classList.contains("score")) next = [ri - 1, c];
    if (!next) return;
    e.preventDefault();
    if (next[0] >= state.rows.length) { state.rows.push(emptyRow()); renderGrid(); }
    var target = document.querySelector('input[data-r="' + next[0] + '"][data-c="' + next[1] + '"]');
    if (target) { target.focus(); target.select(); }
  }

  function snapshot() {
    return JSON.parse(JSON.stringify({ subject: state.subject, rows: state.rows }));
  }
  function restore(snap) {
    state.subject = snap.subject;
    state.rows = snap.rows;
    $("subject").value = snap.subject;
    renderGrid();
    saveDraft();
    notify("ย้อนกลับแล้ว", "ok");
  }

  // ---------------------------------------------------------------
  // สรุปผล
  // ---------------------------------------------------------------
  function evaluated() {
    var T = totalPeriods();
    if (T === null) return [];
    return state.rows.filter(rowHasData).map(function (row, i) {
      var res = evaluate(row, T);
      res.row = row;
      res.room = roomOf(row);
      res.idx = i;
      return res;
    }).sort(function (a, b) {
      return cmpText(a.room, b.room) || cmpText(a.row.no, b.row.no) || a.idx - b.idx;
    });
  }

  /** ชื่อห้องของแถว ("ม.1/1" กับ "1/1" นับเป็นห้องเดียวกัน) — ไม่กรอก = "ไม่ระบุห้อง" */
  function roomOf(r) {
    var v = String(r.room).trim().replace(/\s+/g, "").replace(/^ม\./, "");
    return v || "ไม่ระบุห้อง";
  }

  /** เรียงแบบเข้าใจตัวเลข: 1/2 มาก่อน 1/10 */
  function cmpText(a, b) {
    return String(a).localeCompare(String(b), "th", { numeric: true });
  }

  function roomsOf(list) {
    var seen = {}, out = [];
    list.forEach(function (r) { if (!seen[r.room]) { seen[r.room] = true; out.push(r.room); } });
    return out;
  }

  function fullName(r) {
    return [r.prefix, r.fname, r.lname].join(" ").replace(/\s+/g, " ").trim();
  }

  function renderResults() {
    var list = evaluated();
    var hasData = state.rows.some(rowHasData);
    $("download").disabled = !list.length || typeof ExcelJS === "undefined";
    $("copy").disabled = !list.some(function (r) { return isMs(r.status); });

    if (!list.length) {
      $("rooms").innerHTML = "";
      $("summary").innerHTML = "";
      $("resultTable").innerHTML = '<tbody><tr><td class="muted">' +
        (totalPeriods() === null ? "กรอกคาบเรียนทั้งภาคในขั้นที่ 1" : hasData ? "" : "ยังไม่มีข้อมูลนักเรียน") +
        "</td></tr></tbody>";
      return;
    }

    // แถบเลือกห้อง (แสดงจำนวน มส. ของแต่ละห้อง)
    var rooms = roomsOf(list);
    if (state.room !== "all" && rooms.indexOf(state.room) < 0) state.room = "all";
    var msCount = function (room) {
      return list.filter(function (r) { return (room === "all" || r.room === room) && isMs(r.status); }).length;
    };
    $("rooms").innerHTML = rooms.length < 2 ? "" : ["all"].concat(rooms).map(function (room) {
      var n = msCount(room);
      return '<button class="chip room' + (state.room === room ? " on" : "") + '" data-room="' + escapeHtml(room) + '">' +
        (room === "all" ? "ทุกห้อง" : "ห้อง " + escapeHtml(room)) +
        (n ? ' <b class="ms-n">มส. ' + n + "</b>" : "") + "</button>";
    }).join("");
    list = list.filter(function (r) { return state.room === "all" || r.room === state.room; });

    var counts = { all: list.length };
    ORDER.forEach(function (s) { counts[s] = 0; });
    list.forEach(function (r) { counts[r.status]++; });
    if (state.filter !== "all" && !counts[state.filter]) state.filter = "all";

    var chips = [["all", "ทั้งหมด"]].concat(ORDER.map(function (s) { return [s, STATUS_TEXT[s]]; }));
    $("summary").innerHTML = chips.filter(function (c) { return c[0] === "all" || counts[c[0]] > 0; }).map(function (c) {
      return '<button class="chip chip-' + c[0] + (state.filter === c[0] ? " on" : "") + '" data-f="' + c[0] + '">' + c[1] + " <b>" + counts[c[0]] + "</b></button>";
    }).join("");

    var head = "<thead><tr><th>ห้อง</th><th>เลขที่</th><th>ชื่อ – นามสกุล</th><th class=num>ขาด (คาบ)</th><th class=num>% ที่ขาด</th>" +
      "<th class=num>มาเรียน (คาบ)</th><th class=num>% เวลาเรียน</th><th class=num>ขาดได้อีก (คาบ)</th><th>ผล</th></tr></thead>";
    var rows = list.filter(function (r) { return state.filter === "all" || r.status === state.filter; }).map(function (r) {
      var ok = r.status !== "invalid";
      return '<tr class="row-' + r.status + '"><td>' + escapeHtml(r.room) + "</td><td class=num>" + escapeHtml(r.row.no) + "</td><td>" + escapeHtml(fullName(r.row)) + "</td>" +
        "<td class=num>" + (ok ? fmt(r.absent) : escapeHtml(r.row.absent)) + "</td>" +
        "<td class=num>" + (ok ? fmt(r.absentPct) + "%" : "–") + "</td>" +
        "<td class=num>" + (ok ? fmt(r.attended) : "–") + "</td>" +
        "<td class=num>" + (ok ? fmt(r.percent) + "%" : "–") + "</td>" +
        "<td class=num>" + (ok ? (r.left >= -EPS ? fmt(Math.max(0, r.left)) : "เกิน " + fmt(-r.left)) : "–") + "</td>" +
        '<td><span class="badge st-' + r.status + '">' + STATUS_TEXT[r.status] + "</span>" +
        (r.note ? '<div class="note">' + escapeHtml(r.note) + "</div>" : "") + "</td></tr>";
    }).join("");
    $("resultTable").innerHTML = head + "<tbody>" + (rows || '<tr><td colspan=9 class="muted">ไม่มีรายการ</td></tr>') + "</tbody>";
  }

  // ---------------------------------------------------------------
  // ดาวน์โหลด Excel / คัดลอก
  // ---------------------------------------------------------------
  function toCellValue(v) {
    v = String(v).trim();
    if (v === "") return null;
    if (/^-?\d+(\.\d+)?$/.test(v) && !/^0\d/.test(v)) return Number(v);
    return v;
  }

  function saveBlob(data, fileName) {
    var blob = new Blob([data], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function buildWorkbook() {
    var T = totalPeriods();
    var list = evaluated();
    var wb = new ExcelJS.Workbook();
    var rooms = roomsOf(list);
    writeSheet(wb.addWorksheet("สรุปทุกห้อง"), list, T, "ทุกห้อง");
    if (rooms.length > 1) {
      rooms.forEach(function (room) {
        var name = ("ห้อง " + room).replace(/[\\\/?*\[\]:]/g, "-").slice(0, 31);
        writeSheet(wb.addWorksheet(name), list.filter(function (r) { return r.room === room; }), T, "ห้อง " + room);
      });
    }
    return wb.xlsx.writeBuffer();
  }

  function writeSheet(ws, list, T, scope) {
    var font = { name: "TH SarabunPSK", size: 16 };
    var thin = { style: "thin", color: { argb: "FF999999" } };
    var border = { top: thin, left: thin, bottom: thin, right: thin };
    var FILL = {
      repeat: { type: "pattern", pattern: "solid", fgColor: { argb: "FFF4A6B0" } },
      extra: { type: "pattern", pattern: "solid", fgColor: { argb: "FFFAD3C2" } },
      near: { type: "pattern", pattern: "solid", fgColor: { argb: "FFFCE8B2" } },
      invalid: { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E5E5" } }
    };

    ws.columns = [
      { width: 10 }, { width: 8 }, { width: 14 }, { width: 11 }, { width: 18 }, { width: 20 },
      { width: 12 }, { width: 12 }, { width: 14 }, { width: 14 }, { width: 10 }, { width: 22 }
    ];
    ws.mergeCells("A1:L1");
    ws.getCell("A1").value = "ชื่อวิชา " + state.subject.trim() + " · " + scope;
    ws.getCell("A1").font = { name: font.name, size: 18, bold: true };
    ws.mergeCells("A2:L2");
    ws.getCell("A2").value = "คาบเรียนทั้งภาค " + fmt(T) + " คาบ · ขาดไม่เกิน " + fmt(T * MS_LIMIT / 100) + " คาบ (" + MS_LIMIT +
      "%) มีสิทธิ์สอบ · ขาดเกิน " + MS_LIMIT + "% ถึง " + REPEAT_LIMIT + "% (" + fmt(T * REPEAT_LIMIT / 100) +
      " คาบ) มส. ต้องเรียนเพิ่ม · ขาดเกิน " + REPEAT_LIMIT + "% มส. พิจารณาเรียนซ้ำ";
    ws.getCell("A2").font = font;

    var header = INFO.map(function (f) { return f.label; }).concat(
      ["คาบที่ขาด", "ร้อยละที่ขาด", "คาบที่มาเรียน", "ร้อยละเวลาเรียน", "ผล", "การดำเนินการ"]);
    var hr = ws.getRow(3);
    header.forEach(function (h, i) {
      var c = hr.getCell(i + 1);
      c.value = h;
      c.font = { name: font.name, size: 16, bold: true };
      c.alignment = { horizontal: "center", vertical: "middle" };
      c.border = border;
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE9E2FB" } };
    });

    var first = INFO.length;   // คอลัมน์แรกของตัวเลข (นับจาก 0)
    list.forEach(function (r, i) {
      var row = ws.getRow(4 + i);
      var ok = r.status !== "invalid";
      var vals = INFO.map(function (f) { return f.key === "room" ? r.room : toCellValue(r.row[f.key]); }).concat([
        ok ? r.absent : toCellValue(r.row.absent),
        ok ? round2(r.absentPct) : null,
        ok ? round2(r.attended) : null,
        ok ? round2(r.percent) : null,
        isMs(r.status) ? "มส." : r.status === "invalid" ? "ข้อมูลผิด" : "ผ่าน",
        ACTION_TEXT[r.status]
      ]);
      vals.forEach(function (v, k) {
        var c = row.getCell(k + 1);
        c.value = v;
        c.font = k >= first + 4 && isMs(r.status) ? { name: font.name, size: 16, bold: true, color: { argb: "FFC0263E" } } : font;
        c.border = border;
        if (k >= first || k <= 1) c.alignment = { horizontal: "center" };
        if (FILL[r.status]) c.fill = FILL[r.status];
      });
    });
  }

  function download() {
    var btn = $("download");
    btn.disabled = true;
    buildWorkbook().then(function (buf) {
      var name = state.subject.trim().replace(/[\\/:*?"<>|]/g, " ").trim();
      saveBlob(buf, (name ? name + "_" : "") + "เวลาเรียน_มส.xlsx");
    }).catch(function (err) {
      notify("สร้างไฟล์ไม่สำเร็จ: " + err.message, "error");
    }).then(function () { btn.disabled = false; });
  }

  /** คัดลอกรายชื่อ มส. (เลขที่ ชื่อ คาบที่ขาด % การดำเนินการ) — วางใน Excel / LINE ได้ */
  function copyMs() {
    var ms = evaluated().filter(function (r) { return isMs(r.status) && (state.room === "all" || r.room === state.room); });
    var text = ms.map(function (r) {
      return [r.room, r.row.no, fullName(r.row), "ขาด " + fmt(r.absent) + " คาบ (" + fmt(r.absentPct) + "%)", ACTION_TEXT[r.status]].join("\t");
    }).join("\n");
    var done = function () { $("copyMsg").textContent = "คัดลอกรายชื่อ มส. " + ms.length + " คนแล้ว"; };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    } else { fallbackCopy(text); done(); }
  }

  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (e) { /* ignore */ }
    document.body.removeChild(ta);
  }

  // ---------------------------------------------------------------
  // ข้อความแจ้งเตือน
  // ---------------------------------------------------------------
  var noticeTimer = null;
  function notify(text, kind, undo) {
    var box = $("notice");
    box.className = "notice" + (kind ? " " + kind : "");
    box.innerHTML = "<span></span>" + (undo ? '<button class="btn small" data-undo>ย้อนกลับ</button>' : "") +
      '<button class="x" aria-label="ปิด">×</button>';
    box.firstChild.textContent = text;
    box.hidden = false;
    box.onclick = function (e) {
      if (e.target.closest("[data-undo]")) { undo(); return; }
      if (e.target.closest(".x")) box.hidden = true;
    };
    clearTimeout(noticeTimer);
    if (kind === "ok") noticeTimer = setTimeout(function () { box.hidden = true; }, undo ? 10000 : 5000);
  }

  function round2(n) { return Math.round(n * 100) / 100; }
  function fmt(n) { return Number.isInteger(n) ? String(n) : String(round2(n)); }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // ---------------------------------------------------------------
  // เริ่มต้น
  // ---------------------------------------------------------------
  function init() {
    loadDraft();
    if (!state.rows.length) for (var i = 0; i < 10; i++) state.rows.push(emptyRow());
    $("subject").value = state.subject;
    $("perWeek").value = state.perWeek;
    $("weeks").value = state.weeks;
    $("totalPeriods").value = state.totalPeriods;
    renderGrid();

    $("subject").addEventListener("input", function (e) { state.subject = e.target.value; saveDraft(); });
    // คาบต่อสัปดาห์ × จำนวนสัปดาห์ → คาบทั้งภาค
    function fromWeekly() {
      var p = toNum(state.perWeek), w = String(state.weeks).trim() === "" ? DEFAULT_WEEKS : toNum(state.weeks);
      if (isFinite(p) && p > 0 && isFinite(w) && w > 0) { state.totalPeriods = fmt(p * w); $("totalPeriods").value = state.totalPeriods; }
      refreshAll();
      saveDraft();
    }
    $("perWeek").addEventListener("input", function (e) { state.perWeek = e.target.value; fromWeekly(); });
    $("weeks").addEventListener("input", function (e) { state.weeks = e.target.value; fromWeekly(); });
    $("totalPeriods").addEventListener("input", function (e) {
      state.totalPeriods = e.target.value;
      // กรอกคาบทั้งภาคเอง ไม่ตรงกับคาบ/สัปดาห์ — ล้างช่องคาบ/สัปดาห์กันสับสน
      var p = toNum(state.perWeek), w = String(state.weeks).trim() === "" ? DEFAULT_WEEKS : toNum(state.weeks);
      if (isFinite(p) && Math.abs(p * w - toNum(state.totalPeriods)) > EPS) { state.perWeek = ""; $("perWeek").value = ""; }
      refreshAll();
      saveDraft();
    });

    var grid = $("grid");
    grid.addEventListener("input", onGridInput);
    grid.addEventListener("paste", onGridPaste);
    grid.addEventListener("keydown", onGridKey);
    grid.addEventListener("click", function (e) {
      var b = e.target.closest("[data-del]");
      if (!b) return;
      state.rows.splice(+b.dataset.del, 1);
      if (!state.rows.length) state.rows.push(emptyRow());
      renderGrid();
      saveDraft();
    });

    $("addRows").addEventListener("click", function () {
      for (var i = 0; i < 5; i++) state.rows.push(emptyRow());
      renderGrid();
    });
    $("clearAll").addEventListener("click", function () {
      var before = snapshot();
      state.rows = [];
      for (var i = 0; i < 10; i++) state.rows.push(emptyRow());
      renderGrid();
      saveDraft();
      if (before.rows.some(rowHasData)) notify("ล้างข้อมูลแล้ว", "ok", function () { restore(before); });
    });
    $("download").addEventListener("click", download);
    $("copy").addEventListener("click", copyMs);
    $("summary").addEventListener("click", function (e) {
      var b = e.target.closest(".chip");
      if (!b) return;
      state.filter = b.dataset.f;
      renderResults();
    });
    $("rooms").addEventListener("click", function (e) {
      var b = e.target.closest("[data-room]");
      if (!b) return;
      state.room = b.dataset.room;
      renderResults();
    });
  }

  init();
})();
