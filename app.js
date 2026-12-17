(function () {
  'use strict';

  var state = null;
  var currentView = document.body.getAttribute('data-view') || 'dashboard';
  var horizon = 14;
  var forecastProductId = null;
  var filters = { productSearch: '', category: '', txType: 'all', txProduct: '' };
  var pendingConfirm = null;

  var VIEW_META = {
    dashboard: { title: '数据概览', sub: '经营全貌一屏掌握' },
    products: { title: '商品管理', sub: '维护商品档案与库存基准' },
    transactions: { title: '出入库记录', sub: '每一笔流水都清晰可追溯' },
    forecast: { title: 'AI 销量预测', sub: '三模型自动回测选优，预判未来需求' },
    replenish: { title: '智能补货提醒', sub: '结合预测需求与采购提前期生成补货建议' },
    settings: { title: '数据管理', sub: '演示数据、导入导出与本地存储' }
  };

  function $(s, root) { return (root || document).querySelector(s); }
  function $$(s, root) { return Array.prototype.slice.call((root || document).querySelectorAll(s)); }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (m) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
  }
  function fmt(n, d) {
    var digits = d || 0;
    return Number(n || 0).toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }
  function money(v) { return '¥' + fmt(v, 2); }
  function num(v) { return Number(v) || 0; }
  function save() {
    if (!state) return;
    DataStore.save(state).catch(function (err) { toast('数据同步失败：' + err.message, 'err'); });
  }
  function productById(id) {
    return state.products.filter(function (p) { return p.id === id; })[0];
  }
  function toast(msg, kind) {
    var root = $('#toast-root');
    var el = document.createElement('div');
    el.className = 'toast ' + (kind || 'ok');
    el.textContent = msg;
    root.appendChild(el);
    setTimeout(function () { el.remove(); }, 2800);
  }
  function download(filename, content, type) {
    var blob = new Blob([content], { type: type || 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1200);
  }
  function nextDates(lastISO, n) {
    var out = [];
    var d = new Date(lastISO + 'T00:00:00');
    for (var i = 1; i <= n; i++) {
      var x = new Date(d.getTime());
      x.setDate(x.getDate() + i);
      out.push(DataStore.iso(x));
    }
    return out;
  }
  function dateCN(isoStr) {
    if (!isoStr) return '';
    var p = isoStr.split('-');
    return p[1] + '/' + p[2];
  }

  /* ---------------- SVG chart ---------------- */
  function lineChart(labels, actual, forecast, band, opts) {
    opts = opts || {};
    var w = 960, h = opts.height || 300;
    var pl = 50, pr = 20, pt = 20, pb = 42;
    var n = labels.length;
    var all = actual.concat(forecast).filter(function (v) { return typeof v === 'number' && isFinite(v); });
    var maxV = Math.max(1, Math.max.apply(null, all)) * 1.12;
    var X = function (i) { return pl + (n <= 1 ? 0 : i * (w - pl - pr) / (n - 1)); };
    var Y = function (v) { return pt + (1 - v / maxV) * (h - pt - pb); };

    var svg = '<svg viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" role="img" aria-label="销量趋势图">';
    svg += '<defs><linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#4f6ef7" stop-opacity=".22"/><stop offset="100%" stop-color="#4f6ef7" stop-opacity="0"/></linearGradient></defs>';
    for (var g = 0; g <= 4; g++) {
      var gy = pt + g * (h - pt - pb) / 4;
      var gv = maxV * (1 - g / 4);
      svg += '<line x1="' + pl + '" y1="' + gy + '" x2="' + (w - pr) + '" y2="' + gy + '" stroke="#eef0f6"/>';
      svg += '<text x="' + (pl - 9) + '" y="' + (gy + 4) + '" text-anchor="end" fill="#9aa3b8" font-size="11">' + fmt(gv) + '</text>';
    }
    var step = Math.max(1, Math.ceil(n / 9));
    for (var i = 0; i < n; i += step) {
      svg += '<text x="' + X(i).toFixed(1) + '" y="' + (h - 13) + '" text-anchor="middle" fill="#9aa3b8" font-size="10">' + dateCN(labels[i]) + '</text>';
    }
    if ((n - 1) % step !== 0) {
      svg += '<text x="' + X(n - 1).toFixed(1) + '" y="' + (h - 13) + '" text-anchor="middle" fill="#9aa3b8" font-size="10">' + dateCN(labels[n - 1]) + '</text>';
    }

    function path(arr, start) {
      var d = '', started = false;
      for (var i = 0; i < arr.length; i++) {
        var v = arr[i];
        if (v == null || !isFinite(v)) continue;
        d += (started ? ' L ' : 'M ') + X(start + i).toFixed(1) + ' ' + Y(v).toFixed(1);
        started = true;
      }
      return d;
    }

    var actualPath = path(actual, 0);
    if (actualPath) {
      var areaPath = actualPath + ' L ' + X(actual.length - 1).toFixed(1) + ' ' + Y(0).toFixed(1) + ' L ' + X(0).toFixed(1) + ' ' + Y(0).toFixed(1) + ' Z';
      svg += '<path d="' + areaPath + '" fill="url(#areaGrad)"/>';
      svg += '<path d="' + actualPath + '" fill="none" stroke="#4f6ef7" stroke-width="2.4" stroke-linejoin="round"/>';
    }
    if (forecast && forecast.length) {
      var a = actual.length;
      if (band && a > 0) {
        var pts = [];
        pts.push([X(a - 1), Y(actual[a - 1])]);
        for (var k = 0; k < forecast.length; k++) pts.push([X(a + k), Y(forecast[k] + band)]);
        for (var j = forecast.length - 1; j >= 0; j--) pts.push([X(a + j), Y(Math.max(0, forecast[j] - band))]);
        pts.push([X(a - 1), Y(actual[a - 1])]);
        svg += '<polygon points="' + pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ') + '" fill="#8a5cf0" opacity=".12"/>';
      }
      var fPath = path(forecast, a);
      if (a > 0 && actual[a - 1] != null) {
        fPath = 'M ' + X(a - 1).toFixed(1) + ' ' + Y(actual[a - 1]).toFixed(1) + ' ' + fPath.replace(/^M\s*/, 'L ');
      }
      svg += '<path d="' + fPath + '" fill="none" stroke="#8a5cf0" stroke-width="2.4" stroke-dasharray="6 4" stroke-linejoin="round"/>';
    }
    svg += '</svg>';
    return '<div class="chart-box">' + svg + '</div>';
  }

  function legend(withForecast) {
    var s = '<div class="legend"><span><i style="background:#4f6ef7"></i>实际销量</span>';
    if (withForecast) {
      s += '<span><i style="background:#8a5cf0"></i>AI 预测</span>';
      s += '<span><i style="background:#8a5cf0;opacity:.25"></i>置信区间</span>';
    }
    return s + '</div>';
  }

  function kpi(label, value, unit, foot, icon) {
    return '<div class="kpi"><div class="kpi-label"><span class="kpi-icon">' + icon + '</span>' + label + '</div>' +
      '<div class="kpi-value">' + value + (unit ? '<small>' + unit + '</small>' : '') + '</div>' +
      '<div class="kpi-foot">' + foot + '</div></div>';
  }

  /* ---------------- Views ---------------- */
  function viewDashboard() {
    var salesLast30 = 0;
    var labels = [], actual = [];
    var dateMap = {};
    state.transactions.forEach(function (t) {
      if (t.type === 'out') {
        var p = productById(t.productId);
        dateMap[t.date] = (dateMap[t.date] || 0) + num(t.qty) * (p ? num(p.price) : 0);
      }
    });
    for (var i = 29; i >= 0; i--) {
      var d = DataStore.iso(DataStore.dayOffset(-i));
      labels.push(d);
      actual.push(dateMap[d] || 0);
      salesLast30 += dateMap[d] || 0;
    }
    var stockTotal = state.products.reduce(function (s, p) { return s + num(p.stock); }, 0);
    var lowItems = state.products.filter(function (p) { return num(p.stock) <= num(p.safetyStock); });
    var next7 = state.products.reduce(function (s, p) {
      return s + Forecast.forecastProduct(p, state.transactions, 7).totalForecast;
    }, 0);
    var outCount = state.transactions.filter(function (t) { return t.type === 'out'; }).length;

    var html = '<div class="grid kpi-grid">' +
      kpi('商品种类', fmt(state.products.length), '种', '在库 SKU 总数', '▤') +
      kpi('库存总量', fmt(stockTotal), '件', '当前账面库存合计', '▦') +
      kpi('库存预警', fmt(lowItems.length), '项', '<span class="down">低于安全库存</span>', '⚠') +
      kpi('近30天销售额', money(salesLast30), '', '基于出库流水统计', '¥') +
      kpi('未来7天需求预测', fmt(Math.round(next7)), '件', '<span class="up">AI 模型预测</span>', '◈') +
      '</div>';

    html += '<div class="grid two-col">';
    html += '<div class="card"><div class="card-head"><div><h3 class="card-title">近30天销售趋势</h3><p class="card-desc">按出库流水与商品单价计算的每日销售额</p></div><span class="badge blue">实时统计</span></div>' +
      lineChart(labels, actual, [], 0, { height: 300 }) + legend(false) + '</div>';

    html += '<div class="card"><div class="card-head"><div><h3 class="card-title">库存预警</h3><p class="card-desc">低于安全库存的商品</p></div><span class="badge red">' + lowItems.length + ' 项</span></div>';
    if (!lowItems.length) {
      html += '<div class="empty"><div class="empty-icon">✓</div>当前库存充足</div>';
    } else {
      lowItems.slice(0, 6).forEach(function (p) {
        var ratio = Math.min(100, Math.round(num(p.stock) / Math.max(1, num(p.safetyStock)) * 100));
        var cls = ratio < 50 ? 'danger' : 'warn';
        html += '<div style="padding:9px 0;border-bottom:1px dashed var(--line)">' +
          '<div style="display:flex;justify-content:space-between;font-size:13px"><b>' + esc(p.name) + '</b><span style="color:var(--muted)">' + fmt(p.stock) + ' / ' + fmt(p.safetyStock) + ' ' + esc(p.unit) + '</span></div>' +
          '<div class="bar-track" style="width:100%;margin-top:7px"><div class="bar-fill ' + cls + '" style="width:' + ratio + '%"></div></div></div>';
      });
    }
    html += '</div></div>';

    html += '<div class="card" style="margin-top:18px"><div class="card-head"><div><h3 class="card-title">最近出入库流水</h3><p class="card-desc">共 ' + fmt(state.transactions.length) + ' 条记录，累计 ' + fmt(outCount) + ' 次出库</p></div><button class="btn btn-ghost btn-sm" data-action="nav" data-view="transactions">查看全部</button></div>' +
      txTable(state.transactions.slice(0, 8), false) + '</div>';
    return html;
  }

  function viewProducts() {
    var q = filters.productSearch.trim().toLowerCase();
    var list = state.products.filter(function (p) {
      var okQ = !q || (p.name + ' ' + p.sku + ' ' + p.supplier).toLowerCase().indexOf(q) >= 0;
      var okC = !filters.category || p.category === filters.category;
      return okQ && okC;
    });
    var cats = [];
    state.products.forEach(function (p) { if (cats.indexOf(p.category) < 0) cats.push(p.category); });

    var html = '<div class="toolbar">' +
      '<input class="search" type="search" placeholder="搜索名称 / 编码 / 供应商" value="' + esc(filters.productSearch) + '" data-change="product-search" />' +
      '<select class="select" data-change="product-category"><option value="">全部分类</option>' +
      cats.map(function (c) { return '<option value="' + esc(c) + '"' + (filters.category === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') +
      '</select><div class="spacer"></div><span class="note">共 ' + list.length + ' 个商品</span>' +
      '<button class="btn btn-primary" data-action="add-product">+ 新增商品</button></div>';

    html += '<div class="card"><div class="table-wrap"><table><thead><tr>' +
      '<th>编码</th><th>商品名称</th><th>分类</th><th>库存</th><th>安全库存</th><th>单价</th><th>供应商</th><th>提前期</th><th>状态</th><th>操作</th>' +
      '</tr></thead><tbody>';
    if (!list.length) {
      html += '<tr><td colspan="10"><div class="empty"><div class="empty-icon">▤</div>没有符合条件的商品</div></td></tr>';
    }
    list.forEach(function (p) {
      var low = num(p.stock) <= num(p.safetyStock);
      var badge = low ? '<span class="badge red">库存预警</span>' : '<span class="badge green">正常</span>';
      html += '<tr><td class="cell-sub">' + esc(p.sku) + '</td>' +
        '<td><div class="cell-name">' + esc(p.name) + '</div><div class="cell-sub">' + esc(p.spec) + '</div></td>' +
        '<td>' + esc(p.category) + '</td>' +
        '<td><b>' + fmt(p.stock) + '</b> <span class="cell-sub">' + esc(p.unit) + '</span></td>' +
        '<td>' + fmt(p.safetyStock) + '</td>' +
        '<td>' + money(p.price) + '</td>' +
        '<td>' + esc(p.supplier) + '</td>' +
        '<td>' + fmt(p.leadTime) + ' 天</td>' +
        '<td>' + badge + '</td>' +
        '<td><button class="icon-btn" data-action="edit-product" data-id="' + p.id + '">编辑</button>' +
        '<button class="icon-btn del" data-action="del-product" data-id="' + p.id + '">删除</button></td></tr>';
    });
    html += '</tbody></table></div></div>';
    return html;
  }

  function txTable(list, withDelete) {
    var h = '<div class="table-wrap"><table><thead><tr><th>日期</th><th>商品</th><th>类型</th><th class="text-right">数量</th><th>备注</th>' + (withDelete ? '<th>操作</th>' : '') + '</tr></thead><tbody>';
    if (!list.length) h += '<tr><td colspan="6"><div class="empty"><div class="empty-icon">⇄</div>暂无流水记录</div></td></tr>';
    list.forEach(function (t) {
      var p = productById(t.productId);
      h += '<tr><td>' + esc(t.date) + '</td><td class="cell-name">' + esc(p ? p.name : '已删除商品') + '</td>' +
        '<td><span class="badge ' + (t.type === 'in' ? 'green' : 'blue') + '">' + (t.type === 'in' ? '入库' : '出库') + '</span></td>' +
        '<td class="text-right"><b>' + (t.type === 'in' ? '+' : '−') + fmt(t.qty) + '</b></td>' +
        '<td class="cell-sub">' + esc(t.note || '—') + '</td>' +
        (withDelete ? '<td><button class="icon-btn del" data-action="del-transaction" data-id="' + t.id + '">删除</button></td>' : '') + '</tr>';
    });
    return h + '</tbody></table></div>';
  }

  function viewTransactions() {
    var list = state.transactions.filter(function (t) {
      var okType = filters.txType === 'all' || t.type === filters.txType;
      var okP = !filters.txProduct || t.productId === filters.txProduct;
      return okType && okP;
    }).slice(0, 120);

    var html = '<div class="toolbar"><div class="segmented">' +
      ['all:in全部', 'in:入库', 'out:出库'].map(function (s) {
        var p = s.split(':');
        return '<button data-action="tx-type" data-value="' + p[0] + '" class="' + (filters.txType === p[0] ? 'active' : '') + '">' + p[1] + '</button>';
      }).join('') + '</div>' +
      '<select class="select" data-change="tx-product"><option value="">全部商品</option>' +
      state.products.map(function (p) { return '<option value="' + p.id + '"' + (filters.txProduct === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') +
      '</select><div class="spacer"></div><span class="note">显示最近 ' + list.length + ' 条</span>' +
      '<button class="btn btn-primary" data-action="add-transaction">+ 登记流水</button></div>';
    html += '<div class="card">' + txTable(list, true) + '</div>';
    return html;
  }

  function viewForecast() {
    if (!forecastProductId || !productById(forecastProductId)) forecastProductId = state.products[0].id;
    var f = Forecast.forecastProduct(productById(forecastProductId), state.transactions, horizon);
    var recentSeries = f.series.slice(-30);
    var labels = recentSeries.map(function (p) { return p.date; }).concat(nextDates(recentSeries[recentSeries.length - 1].date, f.forecast.length));
    var actual = recentSeries.map(function (p) { return p.qty; });
    var trendText = f.trendPct >= 0
      ? '<span class="up">上升 ' + fmt(f.trendPct, 1) + '%</span>'
      : '<span class="down">下降 ' + fmt(Math.abs(f.trendPct), 1) + '%</span>';

    var html = '<div class="toolbar"><select class="select" data-change="forecast-product">' +
      state.products.map(function (p) { return '<option value="' + p.id + '"' + (forecastProductId === p.id ? ' selected' : '') + '>' + esc(p.name) + '（' + esc(p.sku) + '）</option>'; }).join('') +
      '</select><select class="select" data-change="forecast-horizon">' +
      [7, 14, 30].map(function (d) { return '<option value="' + d + '"' + (horizon === d ? ' selected' : '') + '>预测未来 ' + d + ' 天</option>'; }).join('') +
      '</select><div class="spacer"></div><span class="model-pill">◈ 自动模型：' + esc(f.modelName) + '</span></div>';

    html += '<div class="grid kpi-grid">' +
      kpi('最佳模型', esc(f.modelShort), '', '回测 MAPE ' + fmt(f.mape, 1) + '%', '◈') +
      kpi('近28天日均', fmt(f.avgDaily, 1), f.product.unit, '较前28天 ' + trendText, '∅') +
      kpi('未来' + horizon + '天预测', fmt(Math.round(f.totalForecast)), f.product.unit, '累计预测需求', '↗') +
      kpi('预测置信带宽', '±' + fmt(f.band, 1), f.product.unit, '基于回测残差 1.5σ', '±') +
      '</div>';

    html += '<div class="card"><div class="card-head"><div><h3 class="card-title">' + esc(f.product.name) + ' · 销量预测曲线</h3><p class="card-desc">实线为历史实际销量，虚线为 AI 预测，阴影为置信区间</p></div></div>' +
      lineChart(labels, actual, f.forecast, f.band, { height: 320 }) + legend(true) + '</div>';

    html += '<div class="grid equal-col" style="margin-top:18px">';
    html += '<div class="card"><div class="card-head"><h3 class="card-title">模型回测对比</h3><span class="badge gray">前80%训练 / 后20%回测</span></div><div class="table-wrap"><table><thead><tr><th>模型</th><th>说明</th><th class="text-right">MAPE</th><th>结果</th></tr></thead><tbody>' +
      (f.models.length ? f.models.map(function (m) {
        return '<tr><td class="cell-name">' + esc(m.name) + '</td><td class="cell-sub">' +
          ({ ma: '近期均值外推', lr: '拟合线性趋势并外推', es: '近期加权平滑' }[m.key] || '') + '</td>' +
          '<td class="text-right">' + fmt(m.mape, 1) + '%</td><td>' + (m.key === f.modelKey ? '<span class="badge green">已选用</span>' : '<span class="badge gray">候选</span>') + '</td></tr>';
      }).join('') : '<tr><td colspan="4"><div class="empty">历史数据不足，暂用移动平均</div></td></tr>') +
      '</tbody></table></div></div>';

    html += '<div class="card"><div class="card-head"><h3 class="card-title">逐日预测明细</h3><span class="badge blue">未来 ' + horizon + ' 天</span></div><div class="table-wrap" style="max-height:330px;overflow-y:auto"><table><thead><tr><th>日期</th><th class="text-right">预测销量</th><th class="text-right">区间下限</th><th class="text-right">区间上限</th></tr></thead><tbody>' +
      f.forecast.map(function (v, i) {
        var dt = nextDates(recentSeries[recentSeries.length - 1].date, f.forecast.length)[i];
        return '<tr><td>' + dateCN(dt) + '</td><td class="text-right"><b>' + fmt(v, 1) + '</b></td><td class="text-right cell-sub">' + fmt(Math.max(0, v - f.band), 1) + '</td><td class="text-right cell-sub">' + fmt(v + f.band, 1) + '</td></tr>';
      }).join('') + '</tbody></table></div></div></div>';

    html += '<div class="card" style="margin-top:18px"><div class="insight"><div class="insight-title">◈ AI 智能洞察</div>' +
      '基于近 60 天出库数据，<b>' + esc(f.product.name) + '</b> 的需求趋势' + trendText + '，系统自动选用 <b>' + esc(f.modelName) + '</b> 模型（回测误差 ' + fmt(f.mape, 1) + '%），预计未来 ' + horizon + ' 天共需 <b>' + fmt(Math.round(f.totalForecast)) + ' ' + esc(f.product.unit) + '</b>。当前库存 ' + fmt(f.product.stock) + ' ' + esc(f.product.unit) + '，建议前往「智能补货提醒」查看补货量。' +
      '</div></div>';
    return html;
  }

  function viewReplenish() {
    var rows = Forecast.replenishment(state, horizon);
    var urgent = rows.filter(function (r) { return r.urgency === 'red'; }).length;
    var suggest = rows.filter(function (r) { return r.urgency === 'orange'; }).length;
    var totalQty = rows.reduce(function (s, r) { return s + r.reorder; }, 0);

    var html = '<div class="toolbar"><select class="select" data-change="replenish-horizon">' +
      [7, 14, 30].map(function (d) { return '<option value="' + d + '"' + (horizon === d ? ' selected' : '') + '>预测周期 ' + d + ' 天</option>'; }).join('') +
      '</select><div class="spacer"></div><span class="badge red">紧急 ' + urgent + '</span><span class="badge orange">建议 ' + suggest + '</span>' +
      '<button class="btn btn-ghost" data-action="export-replenish">导出采购建议</button></div>';

    html += '<div class="grid kpi-grid">' +
      kpi('紧急补货', fmt(urgent), '项', '库存已低于安全库存一半', '⚠') +
      kpi('建议补货', fmt(suggest), '项', '预测需求将耗尽库存', '◇') +
      kpi('合计建议采购', fmt(totalQty), '件', '按当前预测周期计算', '↗') +
      '</div>';

    html += '<div class="card"><div class="card-head"><div><h3 class="card-title">智能补货清单</h3><p class="card-desc">建议补货量 = max(0, 提前期内预测需求 + 安全库存 − 当前库存)</p></div></div><div class="table-wrap"><table><thead><tr>' +
      '<th>商品</th><th class="text-right">当前库存</th><th class="text-right">日均需求</th><th class="text-right">提前期</th><th class="text-right">期内预测</th><th class="text-right">安全库存</th><th class="text-right">建议补货</th><th>紧急程度</th><th>预测模型</th>' +
      '</tr></thead><tbody>';
    rows.forEach(function (r) {
      var badge = r.urgency === 'red' ? '<span class="badge red">紧急补货</span>' : (r.urgency === 'orange' ? '<span class="badge orange">建议补货</span>' : '<span class="badge green">库存充足</span>');
      html += '<tr><td><div class="cell-name">' + esc(r.product.name) + '</div><div class="cell-sub">' + esc(r.product.sku) + '</div></td>' +
        '<td class="text-right"><b>' + fmt(r.product.stock) + '</b></td>' +
        '<td class="text-right">' + fmt(r.forecast.avgDaily, 1) + '</td>' +
        '<td class="text-right">' + r.lead + ' 天</td>' +
        '<td class="text-right">' + fmt(r.demandInLead, 1) + '</td>' +
        '<td class="text-right">' + fmt(r.safety) + '</td>' +
        '<td class="text-right"><b style="color:' + (r.reorder > 0 ? 'var(--primary)' : 'var(--muted)') + '">' + (r.reorder ? fmt(r.reorder) : '—') + '</b></td>' +
        '<td>' + badge + '</td><td class="cell-sub">' + esc(r.forecast.modelShort) + ' · ' + fmt(r.forecast.mape, 1) + '%</td></tr>';
    });
    html += '</tbody></table></div></div>';
    return html;
  }

  function viewSettings() {
    var bytes = 0;
    try { bytes = new Blob([JSON.stringify(state)]).size; } catch (e) { bytes = JSON.stringify(state).length; }
    var html = '<div class="grid equal-col">';
    html += '<div class="card"><div class="card-head"><h3 class="card-title">数据导出与备份</h3><span class="badge blue">JSON</span></div>' +
      '<p class="note">将全部商品档案与出入库流水导出为 JSON 文件，便于备份或迁移到其他设备。</p>' +
      '<div class="divider"></div>' +
      '<div class="stat-line"><span>商品数量</span><b>' + state.products.length + ' 种</b></div>' +
      '<div class="stat-line"><span>流水数量</span><b>' + state.transactions.length + ' 条</b></div>' +
      '<div class="stat-line"><span>数据体积</span><b>' + fmt(bytes / 1024, 1) + ' KB</b></div>' +
      '<div style="margin-top:18px;display:flex;gap:10px"><button class="btn btn-primary" data-action="export-json">导出 JSON</button><button class="btn btn-ghost" data-action="import-json">导入 JSON</button></div></div>';
    html += '<div class="card"><div class="card-head"><h3 class="card-title">演示数据</h3><span class="badge gray">可重置</span></div>' +
      '<p class="note">系统首次打开会自动生成 10 种办公用品与近 60 天的模拟出入库流水（确定性随机种子，结果可复现）。重置将恢复初始演示数据。</p>' +
      '<div class="divider"></div>' +
      '<p class="note">数据保存在云数据库 <b>' + esc(DataStore.STORAGE_LABEL) + '</b>，所有页面与设备共享同一份数据；刷新或换电脑不会丢失。</p>' +
      '<div style="margin-top:18px"><button class="btn btn-danger" data-action="reset-data">恢复演示数据</button></div></div></div>';
    return html;
  }

  var VIEWS = {
    dashboard: viewDashboard,
    products: viewProducts,
    transactions: viewTransactions,
    forecast: viewForecast,
    replenish: viewReplenish,
    settings: viewSettings
  };

  function render() {
    var meta = VIEW_META[currentView];
    $('#page-title').textContent = meta.title;
    $('#page-sub').textContent = meta.sub;
    $$('[data-nav]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-nav') === currentView);
    });
    $('#content').innerHTML = VIEWS[currentView]();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------------- Modals ---------------- */
  function openModal(title, body, onConfirm, confirmText) {
    pendingConfirm = onConfirm;
    $('#modal-root').innerHTML =
      '<div class="modal-mask" data-action="modal-mask"><div class="modal">' +
      '<div class="modal-head"><h3>' + esc(title) + '</h3><button class="icon-btn" data-action="modal-close">✕</button></div>' +
      '<form id="modal-form" onsubmit="return false">' + body + '</form>' +
      '<div class="modal-foot"><button class="btn btn-ghost" data-action="modal-close">取消</button>' +
      '<button class="btn btn-primary" data-action="modal-confirm">' + esc(confirmText || '保存') + '</button></div>' +
      '</div></div>';
  }
  function closeModal() {
    $('#modal-root').innerHTML = '';
    pendingConfirm = null;
  }
  function formData() {
    var form = $('#modal-form');
    var out = {};
    if (!form) return out;
    $$('input,select,textarea', form).forEach(function (el) {
      if (el.name) out[el.name] = el.type === 'file' ? el : el.value.trim();
    });
    return out;
  }
  function f(label, name, value, type, extra) {
    var t = type || 'text';
    if (t === 'select') {
      return '<div class="field"><label>' + label + '</label><select name="' + name + '">' + (extra || '') + '</select></div>';
    }
    return '<div class="field"><label>' + label + '</label><input name="' + name + '" type="' + t + '" value="' + esc(value == null ? '' : value) + '"' + (extra || '') + ' /></div>';
  }

  function productModal(product) {
    var p = product || {};
    var cats = ['办公耗材', '办公设备', '数码存储', '其他'];
    var catOpts = cats.map(function (c) { return '<option value="' + c + '"' + (p.category === c ? ' selected' : '') + '>' + c + '</option>'; }).join('');
    var body = '<div class="field-row">' + f('商品名称 *', 'name', p.name) + f('商品编码 *', 'sku', p.sku) + '</div>' +
      '<div class="field-row">' + f('分类', 'category', '', 'select', catOpts) + f('规格型号', 'spec', p.spec) + '</div>' +
      '<div class="field-row">' + f('单位', 'unit', p.unit || '个') + f('单价（元）', 'price', p.price == null ? 0 : p.price, 'number', ' min="0" step="0.01"') + '</div>' +
      '<div class="field-row">' + f('当前库存', 'stock', p.stock == null ? 0 : p.stock, 'number', ' min="0" step="1"') + f('安全库存', 'safetyStock', p.safetyStock == null ? 0 : p.safetyStock, 'number', ' min="0" step="1"') + '</div>' +
      '<div class="field-row">' + f('供应商', 'supplier', p.supplier) + f('采购提前期（天）', 'leadTime', p.leadTime == null ? 3 : p.leadTime, 'number', ' min="1" step="1"') + '</div>';
    openModal(product ? '编辑商品' : '新增商品', body, function () {
      var d = formData();
      if (!d.name || !d.sku) { toast('商品名称和编码不能为空', 'err'); return false; }
      if (state.products.some(function (x) { return x.sku === d.sku && x.id !== p.id; })) { toast('商品编码已存在', 'err'); return false; }
      var obj = {
        id: p.id || DataStore.uid('P'), name: d.name, sku: d.sku, category: d.category,
        spec: d.spec, unit: d.unit || '个', price: num(d.price), stock: num(d.stock),
        safetyStock: num(d.safetyStock), supplier: d.supplier, leadTime: Math.max(1, num(d.leadTime))
      };
      if (product) state.products[state.products.indexOf(product)] = obj;
      else state.products.unshift(obj);
      save(); closeModal(); render(); toast(product ? '商品已更新' : '商品已添加');
    });
  }

  function transactionModal() {
    var opts = state.products.map(function (p) { return '<option value="' + p.id + '">' + esc(p.name) + '</option>'; }).join('');
    var typeOpts = '<option value="out">出库（销售/领用）</option><option value="in">入库（采购）</option>';
    var body = '<div class="field-row">' + f('商品 *', 'productId', '', 'select', opts) + f('类型', 'type', '', 'select', typeOpts) + '</div>' +
      '<div class="field-row">' + f('数量 *', 'qty', 1, 'number', ' min="1" step="1"') + f('日期', 'date', DataStore.todayISO(), 'date') + '</div>' +
      f('备注', 'note', '');
    openModal('登记出入库流水', body, function () {
      var d = formData();
      var p = productById(d.productId);
      var qty = Math.floor(num(d.qty));
      if (!p) { toast('请选择商品', 'err'); return false; }
      if (qty < 1) { toast('数量必须大于 0', 'err'); return false; }
      var t = { id: DataStore.uid('T'), productId: p.id, type: d.type, qty: qty, date: d.date || DataStore.todayISO(), note: d.note || '' };
      p.stock = Math.max(0, num(p.stock) + (d.type === 'in' ? qty : -qty));
      state.transactions.unshift(t);
      save(); closeModal(); render(); toast('流水已登记，库存已联动更新');
    }, '登记');
  }

  function importModal() {
    var body = '<div class="field"><label>选择 JSON 文件</label><input type="file" name="file" accept=".json,application/json" /></div>' +
      '<p class="field-hint">导入会覆盖当前全部数据，请提前导出备份。</p>';
    openModal('导入数据', body, function () {
      var d = formData();
      var file = d.file && d.file.files && d.file.files[0];
      if (!file) { toast('请先选择文件', 'err'); return false; }
      var reader = new FileReader();
      reader.onload = function (e) {
        try {
          var parsed = DataStore.parse(String(e.target.result));
          state = parsed; save(); closeModal(); render(); toast('数据导入成功');
        } catch (err) { toast('导入失败：' + err.message, 'err'); }
      };
      reader.readAsText(file, 'utf-8');
      return true;
    }, '导入并覆盖');
  }

  function confirmModal(title, text, onYes) {
    openModal(title, '<p style="line-height:1.8;color:#5b6480">' + esc(text) + '</p>', onYes, '确认');
  }

  /* ---------------- Actions ---------------- */
  function exportJSON() {
    var name = 'insightstock-data-' + DataStore.todayISO() + '.json';
    download(name, DataStore.toJSON(state));
    toast('已导出 ' + name);
  }
  function exportReplenish() {
    var rows = Forecast.replenishment(state, horizon);
    var csv = '\ufeff商品编码,商品名称,当前库存,日均需求,提前期(天),期内预测需求,安全库存,建议补货量,紧急程度\n';
    rows.forEach(function (r) {
      csv += [r.product.sku, r.product.name, r.product.stock, r.forecast.avgDaily.toFixed(1), r.lead,
        r.demandInLead.toFixed(1), r.safety, r.reorder, r.label].join(',') + '\n';
    });
    download('补货建议-' + DataStore.todayISO() + '.csv', csv, 'text/csv;charset=utf-8');
    toast('采购建议已导出');
  }

  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var a = el.getAttribute('data-action');
    var id = el.getAttribute('data-id');

    if (a === 'modal-mask') { if (e.target === el) closeModal(); return; }
    if (a === 'modal-close') { closeModal(); return; }
    if (a === 'modal-confirm') { if (pendingConfirm && pendingConfirm() !== false) { /* modal closes inside handler */ } return; }

    if (a === 'nav') { window.location.href = el.getAttribute('data-href'); return; }
    if (a === 'quick-add') { transactionModal(); return; }
    if (a === 'add-product') { productModal(null); return; }
    if (a === 'edit-product') { productModal(productById(id)); return; }
    if (a === 'del-product') {
      var prod = productById(id);
      confirmModal('删除商品', '确定删除「' + (prod ? prod.name : '') + '」吗？该操作不会删除已有流水记录。', function () {
        state.products = state.products.filter(function (p) { return p.id !== id; });
        save(); closeModal(); render(); toast('商品已删除');
      });
      return;
    }
    if (a === 'add-transaction') { transactionModal(); return; }
    if (a === 'del-transaction') {
      var t = state.transactions.filter(function (x) { return x.id === id; })[0];
      if (!t) return;
      confirmModal('删除流水', '删除后库存将自动回滚，确定继续吗？', function () {
        var p = productById(t.productId);
        if (p) p.stock = Math.max(0, num(p.stock) + (t.type === 'in' ? -t.qty : t.qty));
        state.transactions = state.transactions.filter(function (x) { return x.id !== id; });
        save(); closeModal(); render(); toast('流水已删除，库存已回滚');
      });
      return;
    }
    if (a === 'tx-type') { filters.txType = el.getAttribute('data-value'); render(); return; }
    if (a === 'export-quick' || a === 'export-json') { exportJSON(); return; }
    if (a === 'export-replenish') { exportReplenish(); return; }
    if (a === 'import-json') { importModal(); return; }
    if (a === 'reset-data') {
      confirmModal('恢复演示数据', '当前所有商品与流水将被初始演示数据覆盖，确定继续吗？', function () {
        state = DataStore.reset(); closeModal(); render(); toast('已恢复演示数据');
      });
      return;
    }
  });

  document.addEventListener('input', function (e) {
    var c = e.target.getAttribute && e.target.getAttribute('data-change');
    if (c === 'product-search') {
      filters.productSearch = e.target.value;
      var pos = e.target.selectionStart;
      render();
      var next = $('[data-change="product-search"]');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    }
  });

  document.addEventListener('change', function (e) {
    var c = e.target.getAttribute && e.target.getAttribute('data-change');
    if (!c) return;
    var v = e.target.value;
    if (c === 'product-category') { filters.category = v; }
    else if (c === 'tx-product') { filters.txProduct = v; }
    else if (c === 'forecast-product') { forecastProductId = v; }
    else if (c === 'forecast-horizon' || c === 'replenish-horizon') { horizon = num(v) || 14; }
    render();
  });

  $('#menu-toggle').addEventListener('click', function () { $('#sidebar').classList.toggle('open'); });

  $('#today').textContent = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
  DataStore.load().then(function (s) {
    state = s;
    render();
  }).catch(function (err) {
    $('#content').innerHTML = '<div class="card"><h3>数据加载失败</h3><p class="note">' + esc(err.message) + '</p><p class="note">请检查网络后刷新页面。</p></div>';
  });
})();
