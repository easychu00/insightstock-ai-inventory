(function (global) {
  'use strict';

  /* 智库存 v2：数据保存在 Supabase PostgreSQL（public.app_state），
     页面通过 REST API 读写，任何设备打开同一 URL 都看到同一份数据。 */

  var API_URL = 'https://shqgqmcqnvqyppacoeti.supabase.co/rest/v1/app_state?id=eq.main&select=id,data,updated_at';
  var API_KEY = 'sb_publishable_zvFpPCQViUYITcjsG8_maA_M4PHcKxS';
  var STORAGE_LABEL = 'Supabase PostgreSQL · public.app_state';
  var uidSeq = 0;

  function uid(prefix) {
    uidSeq += 1;
    return (prefix || 'ID') + Date.now().toString(36) + uidSeq.toString(36) + Math.random().toString(36).slice(2, 5);
  }

  function iso(date) {
    var y = date.getFullYear();
    var m = String(date.getMonth() + 1).padStart(2, '0');
    var d = String(date.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  function dayOffset(n) {
    var d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + n);
    return d;
  }

  function todayISO() { return iso(dayOffset(0)); }

  function mulberry32(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var PRODUCT_SEED = [
    { sku: 'HA-001', name: 'A4复印纸', category: '办公耗材', spec: '70g / 500张', unit: '包', stock: 120, safetyStock: 40, price: 22, supplier: '晨光文具', leadTime: 3, base: 6 },
    { sku: 'HA-002', name: '中性笔（黑）', category: '办公耗材', spec: '0.5mm / 12支装', unit: '盒', stock: 350, safetyStock: 100, price: 18, supplier: '得力集团', leadTime: 2, base: 17 },
    { sku: 'HA-003', name: '档案文件夹', category: '办公耗材', spec: 'A4 / 蓝色', unit: '个', stock: 80, safetyStock: 30, price: 8, supplier: '晨光文具', leadTime: 4, base: 5 },
    { sku: 'HA-004', name: '订书机', category: '办公设备', spec: '标准型 24/6', unit: '个', stock: 12, safetyStock: 15, price: 18, supplier: '得力集团', leadTime: 5, base: 2 },
    { sku: 'HA-005', name: '便利贴', category: '办公耗材', spec: '76×76mm', unit: '本', stock: 200, safetyStock: 60, price: 6, supplier: '晨光文具', leadTime: 3, base: 8 },
    { sku: 'HA-006', name: '打印机墨盒', category: '办公设备', spec: '兼容 黑色', unit: '个', stock: 6, safetyStock: 8, price: 89, supplier: '耗材直供', leadTime: 7, base: 1.2 },
    { sku: 'HA-007', name: '软皮笔记本', category: '办公耗材', spec: 'A5 / 80页', unit: '本', stock: 150, safetyStock: 50, price: 12, supplier: '晨光文具', leadTime: 3, base: 7 },
    { sku: 'HA-008', name: '透明胶带', category: '办公耗材', spec: '48mm×100m', unit: '卷', stock: 300, safetyStock: 80, price: 4, supplier: '得力集团', leadTime: 2, base: 14 },
    { sku: 'HA-009', name: '科学计算器', category: '办公设备', spec: '函数型', unit: '台', stock: 8, safetyStock: 10, price: 45, supplier: '办公设备城', leadTime: 6, base: 1.5 },
    { sku: 'HA-010', name: 'U盘 32G', category: '数码存储', spec: 'USB 3.0', unit: '个', stock: 40, safetyStock: 15, price: 35, supplier: '数码直供', leadTime: 5, base: 3 }
  ];

  function buildSeedState() {
    var rand = mulberry32(20261217);
    var products = PRODUCT_SEED.map(function (p, i) {
      return Object.assign({}, p, { id: 'P' + String(i + 1).padStart(3, '0') });
    });
    var transactions = [];

    products.forEach(function (p) {
      for (var d = 59; d >= 0; d--) {
        var dateObj = dayOffset(-d);
        var dow = dateObj.getDay();
        var weekFactor = (dow === 0 || dow === 6) ? 0.42 : 1;
        var trend = 1 + (59 - d) * 0.0016;
        var noise = 0.55 + rand() * 0.95;
        var qty = Math.max(0, Math.round(p.base * weekFactor * trend * noise));
        if (qty > 0) {
          transactions.push({ id: uid('T'), productId: p.id, type: 'out', qty: qty, date: iso(dateObj), note: '日常领用/销售' });
        }
        if ((59 - d) % 14 === 0 && d > 0) {
          transactions.push({ id: uid('T'), productId: p.id, type: 'in', qty: Math.round(p.base * 14 * 1.15), date: iso(dateObj), note: '定期采购入库' });
        }
      }
    });

    transactions.sort(function (a, b) { return a.date < b.date ? 1 : (a.date > b.date ? -1 : 0); });

    return {
      products: products,
      transactions: transactions,
      settings: { forecastDays: 14, defaultLeadTime: 3 },
      meta: { createdAt: new Date().toISOString(), demo: true }
    };
  }

  function isValidState(s) {
    return s && Array.isArray(s.products) && Array.isArray(s.transactions);
  }

  function clone(s) { return JSON.parse(JSON.stringify(s)); }
  function headers(extra) {
    var h = { apikey: API_KEY, Authorization: 'Bearer ' + API_KEY, 'Content-Type': 'application/json' };
    if (extra) Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
    return h;
  }

  var writeQueue = Promise.resolve();
  var cache = null;

  var DataStore = {
    STORAGE_LABEL: STORAGE_LABEL,
    API_URL: API_URL,
    uid: uid,
    iso: iso,
    todayISO: todayISO,
    dayOffset: dayOffset,
    seed: buildSeedState,

    load: function () {
      if (cache) return Promise.resolve(clone(cache));
      return fetch(API_URL, { headers: headers(), cache: 'no-store' })
        .then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + r.statusText);
          return r.json();
        })
        .then(function (rows) {
          var s = rows && rows[0] && rows[0].data;
          if (!isValidState(s)) {
            s = buildSeedState();
            return DataStore.save(s).then(function () { cache = s; return clone(s); });
          }
          cache = s;
          return clone(s);
        });
    },

    save: function (s) {
      if (!isValidState(s)) return Promise.reject(new Error('数据结构不正确'));
      cache = clone(s);
      writeQueue = writeQueue.then(function () {
        return fetch(API_URL, {
          method: 'PATCH',
          headers: headers({ Prefer: 'return=minimal' }),
          body: JSON.stringify({ data: s, updated_at: new Date().toISOString() })
        });
      }).then(function (r) {
        if (!r.ok) throw new Error('保存失败：HTTP ' + r.status + ' ' + r.statusText);
      });
      return writeQueue;
    },

    reset: function () { return buildSeedState(); },

    toJSON: function (s) { return JSON.stringify(s, null, 2); },
    parse: function (text) {
      var parsed = JSON.parse(text);
      if (!isValidState(parsed)) throw new Error('数据结构不正确：缺少 products 或 transactions');
      parsed.settings = parsed.settings || { forecastDays: 14, defaultLeadTime: 3 };
      return parsed;
    }
  };

  global.DataStore = DataStore;
})(window);
