// ===ENGINE-START===
    // Copied automatically from Personal_Finance_Manager54.html by tools/mobile/sync_engine.js — do not edit here.

    const HEBREW_MONTHS = [
      "ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני",
      "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"
    ];

    const DEFAULT_EXPENSE_CATEGORIES = {
      "ביטוחים": ["ביטוח דירה", "ביטוח רכב", "ביטוח בריאות", "ביטוח חיים"],
      "רכב ותחבורה": ["דלק", "טיפולים ומוסך", "טסט ורישוי", "כביש 6 וחניה"],
      "מזון וסופר": ["קניות בסופר", "ירקות ופירות", "מאפייה ובשר"],
      "דיור וחשבונות": ["ארנונה", "חשמל", "מים", "ועד בית", "גז"],
      "תקשורת ומנויים": ["סלולר", "אינטרנט וטלוויזיה", "נטפליקס / מנויים"],
      "בריאות וספורט": ["קופת חולים ותרופות", "חדר כושר / אימונים"],
      "קניות לבית": ["ריהוט וציוד", "תחזוקה ותיקונים"],
      "פנאי ומסעדות": ["מסעדות ובתי קפה", "קולנוע והופעות", "חופשות וטיולים"]
    };

    const DEFAULT_INCOME_CATEGORIES = {
      "משכורות ופנסיה": ["משכורת", "פנסיה / גמלה"],
      "הכנסות נוספות": ["הפקדת צ'קים", "הכנסות מביט / פייבוקס", "שכר דירה", "החזרים וזיכויים"]
    };

    const DEFAULT_PAYMENT_METHODS = [
      "אשראי ויזה",
      "אשראי מקס",
      "מזומן",
      "הוראת קבע",
      "העברה בנקאית",
      "ביט / פייבוקס"
    ];

    function getTodayLocalDateStr() {
      const d = new Date();
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${y}-${m}-${day}`;
    }

    function alignDateToYearMonth(currentDateStr, targetYm) {
      if (!targetYm || !targetYm.includes("-")) return currentDateStr || getTodayLocalDateStr();
      const [tyStr, tmStr] = targetYm.split("-");
      const ty = Number(tyStr);
      const tm = Number(tmStr);
      let dayNum = new Date().getDate();
      if (currentDateStr && currentDateStr.includes("-")) {
        const parts = currentDateStr.split("-");
        if (parts.length === 3 && !isNaN(Number(parts[2]))) {
          dayNum = Number(parts[2]);
        }
      }
      const maxDayInMonth = new Date(ty, tm, 0).getDate();
      const clampedDay = Math.min(dayNum, maxDayInMonth);
      return `${tyStr}-${tmStr}-${String(clampedDay).padStart(2, "0")}`;
    }

    function formatYearMonth(year, monthIndex0) {
      return `${year}-${String(monthIndex0 + 1).padStart(2, "0")}`;
    }

    function parseYearMonth(ym) {
      const [y, m] = String(ym).split("-").map(Number);
      return { year: y, monthIndex0: (m || 1) - 1 };
    }

    function addMonthsToYm(ym, offset) {
      const { year, monthIndex0 } = parseYearMonth(ym);
      const total = year * 12 + monthIndex0 + offset;
      const ny = Math.floor(total / 12);
      const nm = ((total % 12) + 12) % 12;
      return formatYearMonth(ny, nm);
    }

    function formatCurrency(val) {
      const n = Number(val) || 0;
      const abs = Math.abs(n).toLocaleString("he-IL", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
      return (n < -0.005 ? "-" : "") + abs + " ₪";
    }

    function formatSignedCurrency(val) {
      const n = Number(val) || 0;
      const abs = Math.abs(n).toLocaleString("he-IL", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
      if (n > 0.005) return "+" + abs + " ₪";
      if (n < -0.005) return "-" + abs + " ₪";
      return "0 ₪";
    }

    function escapeHtml(str) {
      return String(str == null ? "" : str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    function ensureYearExists(year) {
      const yStr = String(year);
      if (!appData.yearlySettings[yStr]) {
        appData.yearlySettings[yStr] = { openingBalance: 0, openingManual: false };
      }
    }

    function yearHasData(year) {
      const yStr = String(year);
      if (appData.yearlySettings[yStr]?.openingManual) return true;
      for (let m = 0; m < 12; m++) {
        const ym = formatYearMonth(year, m);
        if (appData.monthlyBankOutflows[ym] !== undefined && appData.monthlyBankOutflows[ym] !== null) return true;
        const md = getYearMonthData(year, m);
        if (md.incomeTotal > 0 || md.itemizedExpenseTotal > 0 || md.capitalNet !== 0) return true;
      }
      return false;
    }

    function getYearClosingBalance(year) {
      const info = getOpeningBalanceInfo(year);
      let bal = info.value;
      for (let m = 0; m < 12; m++) {
        const md = getYearMonthData(year, m);
        bal += md.netFlow + md.capitalNet;
      }
      return bal;
    }

    function getOpeningBalanceInfo(year) {
      const yStr = String(year);
      ensureYearExists(year);
      const settings = appData.yearlySettings[yStr];
    
      if (settings.openingManual) {
        return { value: Number(settings.openingBalance) || 0, isAutoCarried: false, sourceYear: null };
      }
    
      const prevYear = year - 1;
      if (yearHasData(prevYear)) {
        return {
          value: getYearClosingBalance(prevYear),
          isAutoCarried: true,
          sourceYear: prevYear
        };
      }
    
      return { value: Number(settings.openingBalance) || 0, isAutoCarried: false, sourceYear: null };
    }

    function getTransactionInstallmentStats(tx, targetYear, targetMonthIndex0) {
      const start = parseYearMonth(tx.startMonth);
      const startTotalMonths = start.year * 12 + start.monthIndex0;
      const targetTotalMonths = targetYear * 12 + targetMonthIndex0;
      const diff = targetTotalMonths - startTotalMonths;
      const count = Math.max(1, Number(tx.installmentsCount) || 1);
      const monthlyAmount = (Number(tx.totalAmount) || 0) / count;
    
      const isActiveInMonth = diff >= 0 && diff < count;
      const currentInstallment = isActiveInMonth ? diff + 1 : 0;
    
      const paidCount = Math.min(count, Math.max(0, diff + 1));
      const paidAmount = paidCount * monthlyAmount;
      const remainingAmount = Math.max(0, (Number(tx.totalAmount) || 0) - paidAmount);
      const endYm = addMonthsToYm(tx.startMonth, count - 1);
    
      return {
        isActiveInMonth,
        monthlyAmount,
        currentInstallment,
        totalInstallments: count,
        paidCount,
        paidAmount,
        remainingAmount,
        endYm
      };
    }

    function getYearMonthData(year, monthIndex0) {
      const ym = formatYearMonth(year, monthIndex0);
      const expenseItems = [];
      const incomeItems = [];
      const capitalItems = [];
    
      appData.transactions.forEach(tx => {
        if (tx.type === "expense") {
          const stats = getTransactionInstallmentStats(tx, year, monthIndex0);
          if (stats.isActiveInMonth) {
            const row = { tx, monthlyAmount: stats.monthlyAmount, stats };
            if (tx.isCapital) capitalItems.push(row);
            else expenseItems.push(row);
          }
        } else if (tx.type === "income") {
          const parsed = parseYearMonth(tx.startMonth);
          if (parsed.year === year && parsed.monthIndex0 === monthIndex0) {
            const row = { tx, monthlyAmount: Number(tx.totalAmount) || 0 };
            if (tx.isCapital) capitalItems.push(row);
            else incomeItems.push(row);
          }
        }
      });
    
      const itemizedExpenseTotal = expenseItems.reduce((s, item) => s + item.monthlyAmount, 0);
      const incomeTotal = incomeItems.reduce((s, item) => s + item.monthlyAmount, 0);
      const capitalIncome = capitalItems.filter(r => r.tx.type === "income").reduce((s, r) => s + r.monthlyAmount, 0);
      const capitalExpense = capitalItems.filter(r => r.tx.type === "expense").reduce((s, r) => s + r.monthlyAmount, 0);
      const capitalNet = capitalIncome - capitalExpense;
    
      const rawBankOutflow = appData.monthlyBankOutflows[ym];
      const hasBankOutflow = rawBankOutflow !== undefined && rawBankOutflow !== null && rawBankOutflow !== "";
      const bankOutflow = hasBankOutflow ? Number(rawBankOutflow) : 0;
    
      // v31: the bank outflow includes capital payments too, so reconciliation subtracts ALL itemized
      // expenses (current + capital) — same rule as version 28. Avoids counting a capital payment twice.
      const itemizedAllTotal = itemizedExpenseTotal + capitalExpense;
      let generalExpense = 0;
      let varianceNegative = 0;
      if (hasBankOutflow) {
        const diff = Math.round((bankOutflow - itemizedAllTotal) * 100) / 100;
        if (diff >= 0) {
          generalExpense = diff;
        } else {
          varianceNegative = Math.abs(diff);
        }
      }
    
      const expenseTotal = itemizedExpenseTotal + generalExpense;
      const netFlow = incomeTotal - expenseTotal;
    
      return {
        ym,
        year,
        monthIndex0,
        expenseItems,
        incomeItems,
        capitalItems,
        capitalIncome,
        capitalExpense,
        capitalNet,
        itemizedExpenseTotal,
        itemizedAllTotal,
        hasBankOutflow,
        bankOutflow,
        generalExpense,
        varianceNegative,
        expenseTotal,
        incomeTotal,
        netFlow
      };
    }

    function getElapsedMonthsCount(year) {
      if (year < REAL_CURRENT_YEAR) return 12;
      if (year > REAL_CURRENT_YEAR) return 1;
      // v33: "since start of year" stops at the current month. Future months that already have
      // payments recorded in advance (recurring / installments) are forecasts, not part of year-to-date.
      return REAL_CURRENT_MONTH_INDEX + 1;
    }

    function getChargeDate(tx, year, monthIndex0) {
      let day = 1;
      if (tx.transactionDate && /^\d{4}-\d{2}-\d{2}/.test(tx.transactionDate)) {
        day = Number(tx.transactionDate.slice(8, 10)) || 1;
      }
      const daysInMonth = new Date(year, monthIndex0 + 1, 0).getDate();
      day = Math.min(Math.max(1, day), daysInMonth);
      return `${year}-${String(monthIndex0 + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }

    function getBalanceAsOfToday(year) {
      const todayStr = getTodayLocalDateStr();
      const opening = getOpeningBalanceInfo(year).value;
      const futureItems = [];
      let balance = opening;
      let futureNet = 0;
    
      for (let m = 0; m < 12; m++) {
        const md = getYearMonthData(year, m);
        const lastDayStr = getChargeDate({ transactionDate: "0000-00-31" }, year, m);
        const rows = [
          ...md.incomeItems.map(r => ({ ...r, sign: 1 })),
          ...md.expenseItems.map(r => ({ ...r, sign: -1 })),
          ...md.capitalItems.map(r => ({ ...r, sign: r.tx.type === "income" ? 1 : -1 }))
        ];
        rows.forEach(r => {
          const date = getChargeDate(r.tx, year, m);
          const amt = r.sign * r.monthlyAmount;
          if (date <= todayStr) {
            balance += amt;
          } else {
            futureNet += amt;
            futureItems.push({ tx: r.tx, date, amount: r.monthlyAmount, sign: r.sign, stats: r.stats });
          }
        });
        // "general" expense comes from a bank statement the user typed in — it counts from the start of that month
        if (md.generalExpense > 0) {
          const monthStart = `${year}-${String(m + 1).padStart(2, "0")}-01`;
          if (monthStart <= todayStr) balance -= md.generalExpense;
          else {
            futureNet -= md.generalExpense;
            futureItems.push({ tx: { category: "הוצאות כללי (עו\"ש)", subCategory: "הפרש עו\"ש", type: "expense" }, date: lastDayStr, amount: md.generalExpense, sign: -1 });
          }
        }
      }
    
      futureItems.sort((a, b) => a.date.localeCompare(b.date));
      const r2 = n => Math.round(n * 100) / 100;
      const futureExpense = futureItems.filter(i => i.sign < 0).reduce((s, i) => s + i.amount, 0);
      const futureIncome = futureItems.filter(i => i.sign > 0).reduce((s, i) => s + i.amount, 0);
      return {
        todayStr,
        balance: r2(balance),
        futureItems,
        futureNet: r2(futureNet),
        futureExpense: r2(futureExpense),
        futureIncome: r2(futureIncome),
        yearEndBalance: r2(balance + futureNet),
        isPastYear: year < REAL_CURRENT_YEAR,
        isFutureYear: year > REAL_CURRENT_YEAR
      };
    }

    function formatDayMonthHe(dateStr) {
      const [y, m, d] = String(dateStr).split("-").map(Number);
      return `${d} ב${HEBREW_MONTHS[(m || 1) - 1]}`;
    }

    function getCategoryYtdSum(catName, year, cutoffMonthIdx) {
      let sum = 0;
      for (let m = 0; m <= cutoffMonthIdx; m++) {
        const md = getYearMonthData(year, m);
        md.expenseItems.forEach(item => {
          if (item.tx.category === catName) {
            sum += item.monthlyAmount;
          }
        });
      }
      return sum;
    }

    function getSubCategoryYtdSum(catName, subName, year, cutoffMonthIdx) {
      let sum = 0;
      for (let m = 0; m <= cutoffMonthIdx; m++) {
        const md = getYearMonthData(year, m);
        md.expenseItems.forEach(item => {
          if (item.tx.category === catName && (item.tx.subCategory || "כללי") === subName) {
            sum += item.monthlyAmount;
          }
        });
      }
      return sum;
    }

    function getGeneralExpenseYtdSum(year, cutoffMonthIdx) {
      let sum = 0;
      for (let m = 0; m <= cutoffMonthIdx; m++) {
        sum += getYearMonthData(year, m).generalExpense;
      }
      return sum;
    }

    function syncAllDictionariesFromTransactions() {
      appData.transactions.forEach(tx => {
        const dictKey = tx.type === "income" ? "incomeCategories" : "expenseCategories";
        if (tx.category) {
          if (!appData.dictionaries[dictKey][tx.category]) {
            appData.dictionaries[dictKey][tx.category] = [];
          }
          if (tx.subCategory && tx.subCategory !== "כללי" && !appData.dictionaries[dictKey][tx.category].includes(tx.subCategory)) {
            appData.dictionaries[dictKey][tx.category].push(tx.subCategory);
          }
        }
        if (tx.paymentMethod && !appData.dictionaries.paymentMethods.includes(tx.paymentMethod)) {
          appData.dictionaries.paymentMethods.push(tx.paymentMethod);
        }
      });
    }

    function mergeLoadedData(parsed) {
      if (!parsed || typeof parsed !== "object") return;
      appData.version = parsed.version || 1;
      appData.yearlySettings = parsed.yearlySettings || {};
      appData.monthlyBankOutflows = parsed.monthlyBankOutflows || {};
      appData.transactions = Array.isArray(parsed.transactions) ? parsed.transactions : [];
      appData.pensionReports = Array.isArray(parsed.pensionReports) ? parsed.pensionReports : [];
      const d = parsed.dictionaries || {};
      appData.dictionaries = {
        expenseCategories: d.expenseCategories || JSON.parse(JSON.stringify(DEFAULT_EXPENSE_CATEGORIES)),
        incomeCategories: d.incomeCategories || JSON.parse(JSON.stringify(DEFAULT_INCOME_CATEGORIES)),
        paymentMethods: Array.isArray(d.paymentMethods) && d.paymentMethods.length ? d.paymentMethods : [...DEFAULT_PAYMENT_METHODS]
      };
      syncAllDictionariesFromTransactions();
    }

    function fxMethodKind(method) {
      const s = String(method || "");
      return s.includes("ישראכרט") ? "ISR" : (s.includes("ויזה") || s.includes("מקס") || /visa/i.test(s)) ? "MAX" : s.includes("קבע") ? "SO" : "OTHER";
    }

    function fxMonthRows(y, m) {
      const md = getYearMonthData(y, m);
      const row = (r, sign, capital) => ({
        tx: r.tx, stats: r.stats, sign, capital, amount: r.monthlyAmount, date: getChargeDate(r.tx, y, m), expected: false,
        single: !capital && !(r.stats && r.stats.totalInstallments > 1),
        key: [sign, r.tx.category, r.tx.subCategory, fxMethodKind(r.tx.paymentMethod)].join("|")
      });
      return [
        ...md.incomeItems.map(r => row(r, 1, false)),
        ...md.expenseItems.map(r => row(r, -1, false)),
        ...md.capitalItems.map(r => row(r, r.tx.type === "income" ? 1 : -1, true))
      ];
    }

    function fxExpectedRows(y, m, registered, nextRegistered, hist) {
      const past = [1, 2, 3, 4, 5, 6].map(k => hist(k).filter(r => r.single));
      const keys = new Set([].concat(...past.map(rows => rows.map(r => r.key))));
      const near = (a, b, p) => Math.abs(a - b) <= p * Math.max(Math.abs(a), Math.abs(b)) + 0.005;
      const out = [];
      keys.forEach(key => {
        if (key.split("|")[2] === "אוכל") return;   // groceries are one line per card but never a fixed amount
        const per = past.map(rows => rows.filter(r => r.key === key));
        const one = k => per[k].length === 1 ? per[k][0] : null;
        const sample = [].concat(...per)[0];
        const kind = key.split("|").pop();
        let last = null;
        if (sample.sign > 0) {
          // income: only a stable salary / allowance (two of the last four months nearly equal); a changing one is left out
          if (sample.tx.category !== "משכורות ופנסיה" || !per[0].length) return;
          const four = [0, 1, 2, 3].map(one).filter(Boolean);
          last = four.find((r, i) => four.some((o, j) => j > i && near(r.amount, o.amount, 0.05))) || null;
        } else if (kind === "SO") {
          if (one(0) && one(1) && one(2)) last = one(0);
        } else if (kind !== "OTHER") {
          const a = one(0), b = one(1), c = one(2), bill = sample.tx.category === "דיור וחשבונות";
          if (a && b && c && near(a.amount, b.amount, 0.15) && near(b.amount, c.amount, 0.15)) last = a;       // same charge every month
          else if (a && b && near(a.amount, b.amount, 0)) last = a;                                             // identical in the last two
          else if (a && sample.tx.category === "תקשורת ומנויים" && per.filter(x => x.length).length >= 4) last = a;  // subscription that skipped a month
          else if (!per[0].length && !per[2].length && one(1) && one(3) && (bill || near(one(1).amount, one(3).amount, 0.3))) last = one(1); // every two months
          else if (bill && !per[0].length && !per[1].length && one(2) && !per[3].length && one(4)) last = one(2); // two-month bill that is one month late (the card charge day moved)
        }
        if (!last) return;
        const same = r => r.key === key || (r.sign === last.sign && r.tx.category === last.tx.category && r.tx.subCategory === last.tx.subCategory && near(r.amount, last.amount, 0.15));
        if (registered.some(same) || nextRegistered.some(same)) return;
        out.push({ ...last, stats: null, expected: true, date: getChargeDate(last.tx, y, m) });
      });
      return out;
    }

    function getNextMonthForecast() {
      const todayStr = getTodayLocalDateStr();
      const [cy, cm1] = todayStr.split("-").map(Number);
      const at = k => { const d = new Date(cy, cm1 - 1 + k, 1); return { y: d.getFullYear(), m: d.getMonth() }; };
      const cache = {};
      const reg = k => cache[k] || (cache[k] = fxMonthRows(at(k).y, at(k).m));
      const n = at(1);
      // this month: what should still come. With a bank total typed in, the month is already complete.
      const bankKey = `${cy}-${String(cm1).padStart(2, "0")}`;
      const closed = Number(appData.monthlyBankOutflows[bankKey]) > 0;
      const curAll = fxExpectedRows(cy, cm1 - 1, reg(0), reg(1), k => reg(-k)).filter(r => !(closed && r.sign < 0));
      const nextExpected = fxExpectedRows(n.y, n.m, reg(1), [], k => k === 1 ? [...reg(0), ...curAll] : reg(1 - k));
      // more than 10 days late: it did not leave the bank this month, so it is expected next month (once)
      const lateLimit = new Date(cy, cm1 - 1, Number(todayStr.slice(8, 10)) - 10);
      const isLate = r => new Date(r.date + "T00:00:00") < lateLimit;
      const curExpected = curAll.filter(r => !isLate(r));
      curAll.filter(isLate).forEach(r => {
        if (![...reg(1), ...nextExpected].some(x => x.key === r.key)) nextExpected.push({ ...r, date: `${n.y}-${String(n.m + 1).padStart(2, "0")}-02` });
      });
      const byDate = (a, b) => a.date.localeCompare(b.date) || b.amount - a.amount;
      const curRows = [...reg(0).filter(r => r.date > todayStr), ...curExpected].sort(byDate);
      const nextRows = [...reg(1), ...nextExpected].sort(byDate);
      const r2 = v => Math.round(v * 100) / 100;
      const sum = (rows, f) => r2(rows.filter(f).reduce((s, r) => s + r.amount, 0));
      const all = [...curRows, ...nextRows];
      const start = getBalanceAsOfToday(cy).balance;
      const knownOut = sum(all, r => r.sign < 0 && !r.expected), expectedOut = sum(all, r => r.sign < 0 && r.expected);
      const knownIn = sum(all, r => r.sign > 0 && !r.expected), expectedIn = sum(all, r => r.sign > 0 && r.expected);
      return {
        todayStr, year: n.y, month: n.m, start, curRows, nextRows, knownOut, expectedOut, knownIn, expectedIn,
        afterExpenses: r2(start - knownOut - expectedOut), end: r2(start - knownOut - expectedOut + knownIn + expectedIn)
      };
    }

    function p3IsCreditCard(method) { // same names payIco draws as a card
      const s = String(method || "");
      return s.includes("ישראכרט") || s.includes("ויזה") || s.includes("מקס") || /visa/i.test(s);
    }

    function getNextMonthCardItems(year, monthIndex0) {
      const y = monthIndex0 === 11 ? year + 1 : year, m = (monthIndex0 + 1) % 12;
      const todayStr = getTodayLocalDateStr();
      const md = getYearMonthData(y, m);
      return [...md.expenseItems, ...md.capitalItems.filter(r => r.tx.type === "expense")]
        .filter(r => p3IsCreditCard(r.tx.paymentMethod))
        .map(r => ({ tx: r.tx, stats: r.stats, amount: r.monthlyAmount, date: getChargeDate(r.tx, y, m) }))
        .filter(i => i.date > todayStr)
        .concat(p3ExpectedCardItems(y, m))
        .sort((a, b) => a.date.localeCompare(b.date));
    }

    function p3ExpectedCardItems(y, m) {
      const [ty, tm] = getTodayLocalDateStr().split("-").map(Number); // tm (1-12) = index of the next month
      if (y !== (tm === 12 ? ty + 1 : ty) || m !== tm % 12) return [];
      return getNextMonthForecast().nextRows
        .filter(r => r.expected && r.sign < 0 && ["ISR", "MAX"].includes(fxMethodKind(r.tx.paymentMethod)))
        .map(r => ({ tx: r.tx, stats: null, amount: r.amount, date: r.date, expected: true }));
    }
    