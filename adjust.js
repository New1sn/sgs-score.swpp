/**
 * logic เกลี่ยคะแนน — พอร์ตจาก Google Apps Script เดิม (copyAndAdjust1)
 * เป็น pure function ใช้ได้ทั้งในเบราว์เซอร์และ Node (สำหรับทดสอบ)
 */
(function (root) {
  "use strict";

  var PART_NAMES = [
    "เก็บก่อนกลางภาค",
    "สอบกลางภาค",
    "เก็บหลังกลางภาค",
    "สอบปลายภาค"
  ];

  var PRESETS = {
    A: { label: "35 / 15 / 35 / 15", max: [35, 15, 35, 15], min: [18, 8, 18, 8] },
    B: { label: "40 / 10 / 40 / 10", max: [40, 10, 40, 10], min: [20, 5, 20, 5] }
  };

  var STATUS_TEXT = {
    adjusted: "เกลี่ยแล้ว",
    unchanged: "ผ่านขั้นต่ำอยู่แล้ว",
    raw: "ใส่คะแนนดิบ (รวมไม่ถึงเกณฑ์)",
    invalid: "ข้อมูลผิด",
    error: "เกลี่ยไม่สำเร็จ",
    skip: "ไม่มีคะแนน"
  };

  /** ปัดเศษทศนิยม 2 ตำแหน่ง กันปัญหา floating point เช่น 0.1 + 0.2 */
  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  /** แปลงเป็นตัวเลข — ค่าว่าง/ไม่ใช่ตัวเลข = 0 (เหมือนโค้ดเดิม) */
  function toNumber(value) {
    if (value === "" || value === null || value === undefined) return 0;
    var number = Number(typeof value === "string" ? value.trim() : value);
    return isNaN(number) ? 0 : number;
  }

  function sum(arr) {
    var s = 0;
    for (var i = 0; i < arr.length; i++) s += arr[i];
    return round2(s);
  }

  /**
   * เกลี่ยคะแนน 1 แถว
   * @param {Array} raw คะแนนดิบ 4 ช่อง (ค่าอะไรก็ได้ จะถูกแปลงด้วย toNumber)
   * @param {{min:number[], max:number[]}} preset
   * @returns {{status:string, input:number[], result:number[], total:number, note:string}}
   */
  function adjustRow(raw, preset) {
    var min = preset.min;
    var max = preset.max;
    var n = min.length;
    var input = [];
    for (var i = 0; i < n; i++) input.push(toNumber(raw[i]));
    var total = sum(input);
    var minimumTotal = sum(min);

    function out(status, result, note) {
      return { status: status, input: input, result: result, total: total, note: note || "" };
    }

    // ไม่มีคะแนนเลย -> ข้าม
    if (input.every(function (v) { return v === 0; })) {
      return out("skip", input.slice());
    }

    // คะแนนดิบผิดปกติ (ติดลบ / เกินคะแนนเต็ม)
    var bad = [];
    for (i = 0; i < n; i++) {
      if (input[i] < 0) bad.push(PART_NAMES[i] + " ติดลบ (" + input[i] + ")");
      else if (input[i] > max[i]) bad.push(PART_NAMES[i] + " เกินคะแนนเต็ม " + max[i] + " (" + input[i] + ")");
    }
    if (bad.length) return out("invalid", input.slice(), bad.join(", "));

    // รวมไม่ถึงขั้นต่ำรวม -> ใส่คะแนนดิบ ไม่เกลี่ย
    if (total < minimumTotal) {
      return out("raw", input.slice(),
        "คะแนนรวม " + total + " ต่ำกว่าขั้นต่ำรวม " + minimumTotal);
    }

    // เกลี่ย: ช่องที่ต่ำกว่าขั้นต่ำ ดึงจากช่องที่เกินขั้นต่ำมากที่สุด
    var scores = input.slice();
    var changed = true;
    var moved = false;
    var iteration = 0;
    while (changed && iteration < 50) {
      changed = false;
      iteration++;
      for (var t = 0; t < n; t++) {
        if (scores[t] >= min[t]) continue;
        var need = round2(min[t] - scores[t]);
        var donor = -1;
        var maxExtra = 0;
        for (var d = 0; d < n; d++) {
          if (d === t) continue;
          var extra = round2(scores[d] - min[d]);
          if (extra > maxExtra) { maxExtra = extra; donor = d; }
        }
        if (donor !== -1) {
          var give = Math.min(need, maxExtra);
          scores[t] = round2(scores[t] + give);
          scores[donor] = round2(scores[donor] - give);
          changed = true;
          moved = true;
        }
      }
    }

    // ตรวจผล: ทุกช่องอยู่ระหว่างขั้นต่ำ–เต็ม และผลรวมเท่าเดิม
    for (i = 0; i < n; i++) {
      if (scores[i] < min[i] || scores[i] > max[i]) {
        return out("error", input.slice(), "เกลี่ยแล้ว " + PART_NAMES[i] + " = " + scores[i] + " อยู่นอกช่วง " + min[i] + "–" + max[i]);
      }
    }
    if (sum(scores) !== total) {
      return out("error", input.slice(), "ผลรวมก่อนเกลี่ย " + total + " หลังเกลี่ย " + sum(scores));
    }

    return out(moved ? "adjusted" : "unchanged", scores);
  }

  var api = {
    PART_NAMES: PART_NAMES,
    PRESETS: PRESETS,
    STATUS_TEXT: STATUS_TEXT,
    toNumber: toNumber,
    adjustRow: adjustRow
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ScoreAdjust = api;
})(this);
