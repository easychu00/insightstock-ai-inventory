(function (global) {
  'use strict';

  var MODELS = [
    { key: 'ma', name: '移动平均', short: 'MA' },
    { key: 'lr', name: '线性回归', short: 'LR' },
    { key: 'es', name: '指数平滑', short: 'ES' }
  ];

  function mean(arr) {
    if (!arr.length) return 0;
    return arr.reduce(function (a, b) { return a + b; }, 0) / arr.length;
  }

  function std(arr) {
    if (arr.length < 2) return 0;
    var m = mean(arr);
    var v = arr.reduce(function (s, x) { return s + (x - m) * (x - m); }, 0) / (arr.length - 1);
    return Math.sqrt(v);
  }

  function clamp(v) { return Math.max(0, v); }

  function dailySeries(transactions, productId, days) {
    var map = {};
    for (var i = days - 1; i >= 0; i--) {
      map[DataStore.iso(DataStore.dayOffset(-i))] = 0;
    }
    transactions.forEach(function (t) {
      if (t.productId === productId && t.type === 'out' && Object.prototype.hasOwnProperty.call(map, t.date)) {
        map[t.date] += Number(t.qty) || 0;
      }
    });
    return Object.keys(map).sort().map(function (k) { return { date: k, qty: map[k] }; });
  }

  function movingAverage(series, window, horizon) {
    var win = Math.min(Math.max(2, window || 7), Math.max(1, series.length));
    var v = mean(series.slice(-win).map(function (p) { return p.qty; }));
    return new Array(horizon).fill(clamp(v));
  }

  function linearRegression(series, window, horizon) {
    var win = Math.min(Math.max(3, window || 14), Math.max(2, series.length));
    var pts = series.slice(-win).map(function (p, i) { return { x: i, y: p.qty }; });
    var n = pts.length;
    var mx = mean(pts.map(function (p) { return p.x; }));
    var my = mean(pts.map(function (p) { return p.y; }));
    var num = 0, den = 0;
    pts.forEach(function (p) { num += (p.x - mx) * (p.y - my); den += (p.x - mx) * (p.x - mx); });
    var slope = den === 0 ? 0 : num / den;
    var intercept = my - slope * mx;
    var out = [];
    for (var i = 0; i < horizon; i++) out.push(clamp(intercept + slope * (n + i)));
    return out;
  }

  function exponentialSmoothing(series, alpha, horizon) {
    var a = alpha || 0.35;
    if (!series.length) return new Array(horizon).fill(0);
    var level = series[0].qty;
    for (var i = 1; i < series.length; i++) level = a * series[i].qty + (1 - a) * level;
    return new Array(horizon).fill(clamp(level));
  }

  function predict(modelKey, series, horizon) {
    if (modelKey === 'lr') return linearRegression(series, 14, horizon);
    if (modelKey === 'es') return exponentialSmoothing(series, 0.35, horizon);
    return movingAverage(series, 7, horizon);
  }

  function mape(actual, predicted) {
    var errs = [];
    for (var i = 0; i < actual.length; i++) {
      if (actual[i] > 0) errs.push(Math.abs(actual[i] - (predicted[i] || 0)) / actual[i]);
    }
    if (!errs.length) return 0;
    return mean(errs) * 100;
  }

  function backtest(series) {
    var n = series.length;
    var result = { models: [], best: 'ma', mape: 0, trainN: n, testN: 0 };
    if (n < 8) return result;
    var split = Math.max(5, Math.floor(n * 0.8));
    split = Math.min(split, n - 2);
    var train = series.slice(0, split);
    var test = series.slice(split);
    var actual = test.map(function (p) { return p.qty; });

    result.models = MODELS.map(function (m) {
      var pred = predict(m.key, train, test.length);
      var errs = actual.map(function (v, i) { return (v > 0 ? v - pred[i] : 0); });
      return { key: m.key, name: m.name, mape: mape(actual, pred), residualStd: std(errs) };
    }).sort(function (a, b) { return a.mape - b.mape; });

    result.best = result.models[0].key;
    result.mape = result.models[0].mape;
    result.residualStd = result.models[0].residualStd;
    result.trainN = train.length;
    result.testN = test.length;
    return result;
  }

  function forecastProduct(product, transactions, horizon) {
    var days = 60;
    var series = dailySeries(transactions, product.id, days);
    var bt = backtest(series);
    var forecast = predict(bt.best, series, horizon || 14);
    var band = clamp((bt.residualStd || mean(series.map(function (p) { return p.qty; })) * 0.35) * 1.5);
    var recent = series.slice(-28).map(function (p) { return p.qty; });
    var prev = series.slice(-56, -28).map(function (p) { return p.qty; });
    var avgDaily = mean(recent);
    var prevAvg = mean(prev);
    var trendPct = prevAvg > 0 ? ((avgDaily - prevAvg) / prevAvg) * 100 : 0;
    var model = MODELS.filter(function (m) { return m.key === bt.best; })[0];

    return {
      product: product,
      series: series,
      modelKey: bt.best,
      modelName: model ? model.name : '移动平均',
      modelShort: model ? model.short : 'MA',
      mape: bt.mape,
      models: bt.models,
      band: band,
      avgDaily: avgDaily,
      trendPct: trendPct,
      forecast: forecast,
      totalForecast: forecast.reduce(function (a, b) { return a + b; }, 0),
      horizon: horizon || 14
    };
  }

  function replenishment(state, horizon) {
    var h = horizon || 14;
    var rows = state.products.map(function (p) {
      var f = forecastProduct(p, state.transactions, h);
      var lead = Math.max(1, Number(p.leadTime) || 3);
      var covered = Math.min(lead, h);
      var demandInLead = f.forecast.slice(0, covered).reduce(function (a, b) { return a + b; }, 0);
      if (lead > h) demandInLead += f.avgDaily * (lead - h);
      var safety = Number(p.safetyStock) || 0;
      var reorder = Math.max(0, Math.ceil(demandInLead + safety - Number(p.stock || 0)));
      var urgency = 'green', label = '库存充足';
      if (p.stock <= safety * 0.5) { urgency = 'red'; label = '紧急补货'; }
      else if (reorder > 0) { urgency = 'orange'; label = '建议补货'; }
      return {
        product: p, forecast: f, lead: lead, demandInLead: demandInLead,
        safety: safety, reorder: reorder, urgency: urgency, label: label
      };
    });
    var order = { red: 0, orange: 1, green: 2 };
    rows.sort(function (a, b) { return (order[a.urgency] - order[b.urgency]) || (b.reorder - a.reorder); });
    return rows;
  }

  global.Forecast = {
    MODELS: MODELS,
    dailySeries: dailySeries,
    backtest: backtest,
    forecastProduct: forecastProduct,
    replenishment: replenishment,
    mean: mean
  };
})(window);
