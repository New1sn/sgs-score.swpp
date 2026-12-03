(function () {
  "use strict";

  var SA = window.ScoreAdjust;
  var TEMPLATE_ROWS = 38;      // ไฟล์ตัวอย่างมีแถวข้อมูล 3–40
  var FIRST_ROW = 3;           // แถวแรกของข้อมูลในไฟล์ Excel
  var DRAFT_KEY = "sgs-adjust-draft-v1";

  // คอลัมน์ข้อมูลนักเรียน (ตรงกับคอลัมน์ A–E ในไฟล์ตัวอย่าง)
  var INFO = [
    { key: "no", label: "เลขที่", cls: "w-no" },
    { key: "sid", label: "เลขประจำตัว", cls: "w-sid" },
    { key: "prefix", label: "คำนำหน้า", cls: "w-prefix" },
    { key: "fname", label: "ชื่อ", cls: "w-name" },
    { key: "lname", label: "นามสกุล", cls: "w-name" }
  ];
  var SCORE_COLS = ["F", "G", "H", "I"];  // คะแนนดิบในไฟล์
  var TOTAL_COL = "J";
  var OUT_COLS = ["L", "M", "N", "O"];    // คะแนนหลังเกลี่ยในไฟล์
  var NCOLS = INFO.length + 4;            // จำนวนช่องที่กรอกได้ต่อแถว

  var state = {
    subject: "",
    preset: "A",
    rows: [],      // { no, sid, prefix, fname, lname, s: ["", "", "", ""] }
    results: [],
    filter: "all"
  };

  var $ = function (id) { return document.getElementById(id); };

  function emptyRow() { return { no: "", sid: "", prefix: "", fname: "", lname: "", s: ["", "", "", ""] }; }

  function cellGet(row, c) { return c < INFO.length ? row[INFO[c].key] : row.s[c - INFO.length]; }
  function cellSet(row, c, v) { if (c < INFO.length) row[INFO[c].key] = v; else row.s[c - INFO.length] = v; }

  function rowHasData(r) {
    return INFO.some(function (f) { return String(r[f.key]).trim() !== ""; }) ||
      r.s.some(function (v) { return String(v).trim() !== ""; });
  }

  // ---------------------------------------------------------------
  // บันทึกร่าง (เฉพาะในเบราว์เซอร์นี้)
  // ---------------------------------------------------------------
  function saveDraft() {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ subject: state.subject, preset: state.preset, rows: state.rows })); } catch (e) { /* ignore */ }
  }
  function loadDraft() {
    try {
      var d = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
      if (d && Array.isArray(d.rows)) {
        state.subject = d.subject || "";
        state.preset = SA.PRESETS[d.preset] ? d.preset : "A";
        state.rows = d.rows.map(function (r) {
          var row = emptyRow();
          INFO.forEach(function (f) { row[f.key] = r[f.key] == null ? "" : String(r[f.key]); });
          row.s = [0, 1, 2, 3].map(function (i) { return r.s && r.s[i] != null ? String(r.s[i]) : ""; });
          return row;
        });
      }
    } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------
  // รูปแบบคะแนน
  // ---------------------------------------------------------------
  function renderPresets() {
    $("presets").innerHTML = Object.keys(SA.PRESETS).map(function (key) {
      var p = SA.PRESETS[key];
      var rows = SA.PART_NAMES.map(function (name, i) {
        return "<li><span>" + name + "</span><b>" + p.max[i] + "</b><em>ขั้นต่ำ " + p.min[i] + "</em></li>";
      }).join("");
      var minTotal = p.min.reduce(function (a, b) { return a + b; }, 0);
      return '<label class="preset p-' + key + '">' +
        '<input type="radio" name="preset" value="' + key + '"' + (key === state.preset ? " checked" : "") + ">" +
        '<div class="preset-body"><div class="preset-head">แบบ ' + p.label + "</div><ul>" + rows + "</ul>" +
        '<div class="preset-foot">ขั้นต่ำรวม ' + minTotal + " คะแนน</div></div></label>";
    }).join("");
  }

  // ---------------------------------------------------------------
  // ตารางกรอกคะแนน
  // ---------------------------------------------------------------
  function renderGrid() {
    var p = SA.PRESETS[state.preset];
    var head = "<thead><tr><th class=\"idx\">#</th>" +
      INFO.map(function (f) { return '<th class="' + f.cls + '">' + f.label + "</th>"; }).join("") +
      SA.PART_NAMES.map(function (n, i) { return '<th class="w-score">' + n + '<span class="max">เต็ม ' + p.max[i] + "</span></th>"; }).join("") +
      '<th class="w-score">รวม</th><th></th></tr></thead>';

    var body = state.rows.map(function (r, ri) {
      var cells = "";
      for (var c = 0; c < NCOLS; c++) {
        var isScore = c >= INFO.length;
        cells += "<td><input data-r=\"" + ri + "\" data-c=\"" + c + "\"" +
          (isScore ? ' inputmode="decimal" class="score"' : "") +
          ' value="' + escapeHtml(cellGet(r, c)) + '" aria-label="' +
          (isScore ? SA.PART_NAMES[c - INFO.length] : INFO[c].label) + " แถว " + (ri + 1) + '"></td>';
      }
      return "<tr><td class=\"idx\">" + (ri + 1) + "</td>" + cells +
        '<td class="total" data-total="' + ri + '"></td>' +
        '<td><button class="del" data-del="' + ri + '" title="ลบแถว" aria-label="ลบแถว ' + (ri + 1) + '">×</button></td></tr>';
    }).join("");

    $("grid").innerHTML = head + "<tbody>" + body + "</tbody>";
    for (var i = 0; i < state.rows.length; i++) refreshRow(i);
    updateGridInfo();
  }

  /** อัปเดตผลรวมและสีเตือนของแถว โดยไม่ render ใหม่ทั้งตาราง (ไม่เสีย focus) */
  function refreshRow(ri) {
    var p = SA.PRESETS[state.preset];
    var r = state.rows[ri];
    var total = 0, any = false;
    for (var i = 0; i < 4; i++) {
      var raw = String(r.s[i]).trim();
      var input = document.querySelector('input[data-r="' + ri + '"][data-c="' + (INFO.length + i) + '"]');
      var bad = false;
      if (raw !== "") {
        var n = Number(raw);
        bad = isNaN(n) || n < 0 || n > p.max[i];
        if (!isNaN(n)) { total += n; any = true; }
      }
      if (input) input.classList.toggle("bad", bad);
    }
    var t = document.querySelector('[data-total="' + ri + '"]');
    if (t) t.textContent = any ? fmt(Math.round(total * 100) / 100) : "";
  }

  function updateGridInfo() {
    var n = state.rows.filter(rowHasData).length;
    $("gridInfo").textContent = "มีข้อมูล " + n + " คน";
  }

  function onGridInput(e) {
    var el = e.target;
    if (el.dataset.r === undefined) return;
    var ri = +el.dataset.r, c = +el.dataset.c;
    cellSet(state.rows[ri], c, el.value);
    if (c >= INFO.length) refreshRow(ri);
    updateGridInfo();
    saveDraft();
  }

  /** วางข้อมูลหลายช่องจาก Excel (คั่นด้วย tab / ขึ้นบรรทัดใหม่) */
  function onGridPaste(e) {
    var el = e.target;
    if (el.dataset.r === undefined) return;
    var text = (e.clipboardData || window.clipboardData).getData("text");
    if (!/[\t\n]/.test(text.replace(/\r?\n$/, ""))) return; // ค่าเดียว ให้เบราว์เซอร์วางตามปกติ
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

  // ---------------------------------------------------------------
  // Excel: อ่าน/เขียนด้วยไฟล์ตัวอย่าง
  // ---------------------------------------------------------------
  function b64ToBytes(b64) {
    var bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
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

  /** ค่าในเซลล์ ExcelJS → ข้อความ (รองรับสูตร, rich text, hyperlink) */
  function cellText(cell) {
    var v = cell.value;
    if (v === null || v === undefined) return "";
    if (typeof v === "object") {
      if (v instanceof Date) return v.toLocaleDateString("th-TH");
      if ("result" in v) v = v.result;
      else if (v.richText) v = v.richText.map(function (t) { return t.text; }).join("");
      else if ("text" in v) v = v.text;
      if (v === null || v === undefined || typeof v === "object") return "";
    }
    return String(v).trim();
  }

  /** หาแถวหัวตาราง (แถวที่คอลัมน์ A เป็น "เลขที่") ใน 10 แถวแรก — ไม่พบใช้แถว 2 ตามฟอร์ม */
  function findHeaderRow(ws) {
    for (var r = 1; r <= Math.min(10, ws.rowCount); r++) {
      if (cellText(ws.getCell("A" + r)).replace(/\s/g, "") === "เลขที่") return r;
    }
    return FIRST_ROW - 1;
  }

  /** อ่านนักเรียนจากชีต: คอลัมน์ A–E ข้อมูล, F–I คะแนน, เริ่มแถวถัดจากหัวตาราง */
  function readSheet(ws) {
    var header = findHeaderRow(ws);
    var rows = [];
    for (var r = header + 1; r <= ws.rowCount; r++) {
      var row = emptyRow();
      INFO.forEach(function (f, i) { row[f.key] = cellText(ws.getRow(r).getCell(i + 1)); });
      row.s = SCORE_COLS.map(function (col) { return cellText(ws.getCell(col + r)); });
      if (rowHasData(row)) rows.push(row);
    }
    var title = cellText(ws.getCell("A1")).replace(/^ชื่อวิชา\s*/, "");
    return { rows: rows, title: title };
  }

  /** นำเข้าไฟล์ที่กรอกตามฟอร์ม — ใช้ชีตแรกที่มีข้อมูลนักเรียน */
  function importFile(file) {
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) {
      notify("รองรับเฉพาะไฟล์ .xlsx — ถ้าเป็น .xls หรือ Google Sheets ให้บันทึก/ดาวน์โหลดเป็น .xlsx ก่อน", "error");
      return;
    }
    if (typeof ExcelJS === "undefined") {
      notify("โหลดไลบรารี Excel ไม่สำเร็จ — ตรวจสอบอินเทอร์เน็ตแล้วรีเฟรชหน้า", "error");
      return;
    }
    notify("กำลังอ่านไฟล์ " + file.name + " …");
    var reader = new FileReader();
    reader.onerror = function () { notify("อ่านไฟล์ไม่ได้ — ถ้าไฟล์เปิดอยู่ใน Excel ให้บันทึกและปิดก่อน", "error"); };
    reader.onload = function (e) {
      var wb = new ExcelJS.Workbook();
      wb.xlsx.load(e.target.result).then(function () {
        var found = null;
        for (var i = 0; i < wb.worksheets.length && !found; i++) {
          var got = readSheet(wb.worksheets[i]);
          if (got.rows.length) found = got;
        }
        if (!found) {
          notify("ไม่พบข้อมูลนักเรียนในไฟล์ " + file.name + " — ตรวจว่ากรอกข้อมูลใต้แถวหัวตาราง (เลขที่) และบันทึกไฟล์แล้ว", "error");
          return;
        }
        var before = snapshot();
        state.rows = found.rows;
        while (state.rows.length < 5) state.rows.push(emptyRow());
        if (found.title) { state.subject = found.title; $("subject").value = found.title; }
        $("resultCard").hidden = true;
        renderGrid();
        saveDraft();
        notify("นำเข้า " + found.rows.length + " คน จาก " + file.name, "ok",
          before.rows.some(rowHasData) ? function () { restore(before); } : null);
      }).catch(function (err) {
        notify("เปิดไฟล์ไม่ได้ (" + err.message + ") — ลองเปิดใน Excel แล้วบันทึกเป็น .xlsx ใหม่", "error");
      });
    };
    reader.readAsArrayBuffer(file);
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
  // ข้อความแจ้งเตือนบนหน้าเว็บ (แทน alert/confirm ที่บางเบราว์เซอร์บล็อก)
  // ---------------------------------------------------------------
  var noticeTimer = null;
  function notify(text, kind, undo) {
    var box = $("notice");
    box.className = "notice" + (kind ? " " + kind : "");
    box.innerHTML = '<span></span>' + (undo ? '<button class="btn small" data-undo>ย้อนกลับ</button>' : "") +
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

  function downloadBlankForm() {
    saveBlob(b64ToBytes(window.SGS_TEMPLATES.input), "ฟอร์มสำหรับกรอกข้อมูล.xlsx");
  }

  /** ค่าที่จะเขียนลงเซลล์: ตัวเลขถ้าเป็นตัวเลข (ยกเว้นขึ้นต้นด้วย 0 เช่นเลขประจำตัว) ไม่อย่างนั้นเป็นข้อความ */
  function toCellValue(v) {
    v = String(v).trim();
    if (v === "") return null;
    if (/^-?\d+(\.\d+)?$/.test(v) && !/^0\d/.test(v)) return Number(v);
    return v;
  }

  function copyStyle(ws, fromRow, toRow, cols) {
    cols.forEach(function (col) {
      ws.getCell(col + toRow).style = JSON.parse(JSON.stringify(ws.getCell(col + fromRow).style || {}));
    });
    ws.getRow(toRow).height = ws.getRow(fromRow).height;
  }

  function buildOutput() {
    var wb = new ExcelJS.Workbook();
    return wb.xlsx.load(b64ToBytes(window.SGS_TEMPLATES.output)).then(function () {
      var ws = wb.worksheets[0];
      ws.getCell("A1").value = "ชื่อวิชา " + state.subject.trim();
      var allCols = ["A", "B", "C", "D", "E"].concat(SCORE_COLS, [TOTAL_COL], OUT_COLS);

      state.results.forEach(function (res, i) {
        var r = FIRST_ROW + i;
        if (i >= TEMPLATE_ROWS) copyStyle(ws, FIRST_ROW, r, allCols);
        var row = res.row;
        INFO.forEach(function (f, c) { ws.getRow(r).getCell(c + 1).value = toCellValue(row[f.key]); });
        SCORE_COLS.forEach(function (col, k) { ws.getCell(col + r).value = toCellValue(row.s[k]); });
        ws.getCell(TOTAL_COL + r).value = res.status === "skip" ? null : res.total;
        OUT_COLS.forEach(function (col, k) { ws.getCell(col + r).value = writable(res) ? res.result[k] : null; });
      });
      return wb.xlsx.writeBuffer();
    });
  }

  function download() {
    var btn = $("download");
    btn.disabled = true;
    buildOutput().then(function (buf) {
      var name = state.subject.trim().replace(/[\\/:*?"<>|]/g, " ").trim();
      saveBlob(buf, (name ? name + "_" : "") + "คะแนนหลังเกลี่ย.xlsx");
    }).catch(function (err) {
      notify("สร้างไฟล์ไม่สำเร็จ: " + err.message, "error");
    }).then(function () { btn.disabled = false; });
  }

  // ---------------------------------------------------------------
  // เกลี่ยคะแนน + แสดงผล
  // ---------------------------------------------------------------
  function run() {
    var p = SA.PRESETS[state.preset];
    var data = state.rows.filter(rowHasData);
    if (!data.length) { notify("ยังไม่มีข้อมูลนักเรียน — กรอกคะแนนหรือนำเข้าไฟล์ฟอร์มก่อน", "error"); return; }
    var bad = data.filter(function (r) {
      return r.s.some(function (v) { v = String(v).trim(); return v !== "" && isNaN(Number(v)); });
    });
    if (bad.length) notify("มี " + bad.length + " แถวที่ช่องคะแนนไม่ใช่ตัวเลข — นับเป็น 0 กรุณาตรวจสอบ", "error");
    else $("notice").hidden = true;

    state.results = data.map(function (row) {
      var res = SA.adjustRow(row.s, p);
      res.row = row;
      return res;
    });
    state.filter = "all";
    renderResults();
    $("resultCard").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  var ORDER = ["adjusted", "unchanged", "raw", "invalid", "error", "skip"];

  function renderResults() {
    var counts = { all: state.results.length };
    ORDER.forEach(function (s) { counts[s] = 0; });
    state.results.forEach(function (r) { counts[r.status]++; });

    var chips = [["all", "ทั้งหมด"]].concat(ORDER.map(function (s) { return [s, SA.STATUS_TEXT[s]]; }));
    $("summary").innerHTML = chips.filter(function (c) { return c[0] === "all" || counts[c[0]] > 0; }).map(function (c) {
      return '<button class="chip' + (state.filter === c[0] ? " on" : "") + '" data-f="' + c[0] + '">' + c[1] + " <b>" + counts[c[0]] + "</b></button>";
    }).join("");

    var names = SA.PART_NAMES;
    var head =
      "<thead><tr><th rowspan=2>เลขที่</th><th rowspan=2>ชื่อ – นามสกุล</th>" +
      '<th colspan=4 class="grp">คะแนนเดิม</th><th colspan=4 class="grp grp-new">หลังเกลี่ย</th><th rowspan=2>รวม</th><th rowspan=2>สถานะ</th></tr><tr>' +
      names.map(function (n) { return "<th>" + shortName(n) + "</th>"; }).join("") +
      names.map(function (n) { return '<th class="col-new">' + shortName(n) + "</th>"; }).join("") +
      "</tr></thead>";

    var rows = state.results.filter(function (r) {
      return state.filter === "all" || r.status === state.filter;
    }).map(function (r) {
      var fullName = [r.row.prefix, r.row.fname, r.row.lname].join(" ").replace(/\s+/g, " ").trim();
      var oldCells = r.input.map(function (v) { return '<td class="num">' + fmt(v) + "</td>"; }).join("");
      var newCells = r.result.map(function (v, i) {
        var diff = Math.round((v - r.input[i]) * 100) / 100;
        var cls = "num col-new" + (diff > 0 ? " up" : diff < 0 ? " down" : "");
        var tag = diff ? " <small>" + (diff > 0 ? "+" : "") + fmt(diff) + "</small>" : "";
        return '<td class="' + cls + '">' + (writable(r) ? fmt(v) + tag : "–") + "</td>";
      }).join("");
      return "<tr><td class=num>" + escapeHtml(r.row.no) + "</td><td>" + escapeHtml(fullName) + "</td>" +
        oldCells + newCells + '<td class="num">' + fmt(r.total) + "</td>" +
        '<td><span class="badge st-' + r.status + '">' + SA.STATUS_TEXT[r.status] + "</span>" +
        (r.note ? '<div class="note">' + escapeHtml(r.note) + "</div>" : "") + "</td></tr>";
    }).join("");

    $("resultTable").innerHTML = head + "<tbody>" + (rows || '<tr><td colspan=12 class="muted">ไม่มีรายการ</td></tr>') + "</tbody>";
    $("resultCard").hidden = false;
    $("copyMsg").textContent = "";
  }

  function shortName(n) {
    return { "เก็บก่อนกลางภาค": "เก็บ 1", "สอบกลางภาค": "กลางภาค", "เก็บหลังกลางภาค": "เก็บ 2", "สอบปลายภาค": "ปลายภาค" }[n] || n;
  }

  /** แถวที่จะเขียนคะแนนหลังเกลี่ย (เหมือนสคริปต์เดิม: เกลี่ยสำเร็จ + ใส่คะแนนดิบ) */
  function writable(r) {
    return r.status === "adjusted" || r.status === "unchanged" || r.status === "raw";
  }

  function fmt(n) {
    return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /** คัดลอกคะแนนหลังเกลี่ย 4 ช่อง ทีละแถวตามลำดับนักเรียน — วางลงช่อง L3 ของไฟล์ได้ตรงแถว */
  function copyResults() {
    var text = state.results.map(function (r) { return writable(r) ? r.result.map(fmt).join("\t") : ""; }).join("\n");
    var done = function () { $("copyMsg").textContent = "คัดลอก " + state.results.length + " แถวแล้ว"; };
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
  // เริ่มต้น
  // ---------------------------------------------------------------
  function init() {
    loadDraft();
    if (!state.rows.length) for (var i = 0; i < 10; i++) state.rows.push(emptyRow());
    $("subject").value = state.subject;
    renderPresets();
    renderGrid();

    if (typeof ExcelJS === "undefined") {
      $("download").disabled = true;
      $("blankForm").disabled = true;
      $("gridInfo").textContent = "โหลดไลบรารี Excel ไม่สำเร็จ — ต้องต่ออินเทอร์เน็ตเพื่อนำเข้า/ดาวน์โหลดไฟล์";
    }

    $("subject").addEventListener("input", function (e) { state.subject = e.target.value; saveDraft(); });
    $("presets").addEventListener("change", function (e) {
      if (e.target.name !== "preset") return;
      state.preset = e.target.value;
      renderGrid();
      saveDraft();
      if (!$("resultCard").hidden) run();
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
      state.results = [];
      $("resultCard").hidden = true;
      renderGrid();
      saveDraft();
      if (before.rows.some(rowHasData)) notify("ล้างข้อมูลแล้ว", "ok", function () { restore(before); });
    });
    $("importFile").addEventListener("change", function (e) { importFile(e.target.files[0]); e.target.value = ""; });
    $("blankForm").addEventListener("click", downloadBlankForm);

    $("run").addEventListener("click", run);
    $("download").addEventListener("click", download);
    $("copy").addEventListener("click", copyResults);
    $("summary").addEventListener("click", function (e) {
      var b = e.target.closest(".chip");
      if (!b) return;
      state.filter = b.dataset.f;
      renderResults();
    });
  }

  // เปิดให้ทดสอบจาก console ได้
  window.SGSApp = { state: state, run: run, renderGrid: renderGrid, buildOutput: buildOutput, emptyRow: emptyRow };

  init();
})();
