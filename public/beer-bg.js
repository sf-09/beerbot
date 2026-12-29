/* <beer-bg> — animated beer canvas: liquid, foam, rising bubbles.
   Attributes: tone (lager|hazy|amber|stout), level (0-100), foam (px),
   speed (multiplier), density (bubble multiplier), paused (true/false),
   bg (color painted above the liquid). */
(function () {
  'use strict';
  if (customElements.get('beer-bg')) return;

  var TONES = {
    lager: { liquid: ['#FFD469', '#F4A81D', '#D97C06'], foam: '#FFF9ED', foamEdge: '#E3CD9E', bubble: '255,246,218' },
    water: { liquid: ['#C9EEF7', '#8FD4EA', '#5BB6D6'], foam: '#FFFFFF', foamEdge: '#BFE3EE', bubble: '255,255,255' },
    hazy:  { liquid: ['#FCD98B', '#F2B23F', '#E09217'], foam: '#FFFCF4', foamEdge: '#E6D6AE', bubble: '255,250,232' },
    amber: { liquid: ['#EBA344', '#C96E11', '#8F4506'], foam: '#FFF4E0', foamEdge: '#D8BE8C', bubble: '255,238,206' },
    stout: { liquid: ['#593315', '#2E1808', '#150A03'], foam: '#E7D3A9', foamEdge: '#B89C68', bubble: '255,228,182' }
  };

  function hexToRgb(hex) {
    var m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return m ? parseInt(m[1], 16) + ',' + parseInt(m[2], 16) + ',' + parseInt(m[3], 16) : '0,0,0';
  }

  class BeerBg extends HTMLElement {
    constructor() {
      super();
      this._cfg = { tone: 'lager', level: 55, foam: 56, speed: 1, density: 1, paused: false, bg: 'transparent', tint: '' };
      this._disp = null;
      this._churn = 0;
      this._pausedExplicit = false;
      this._bubbles = [];
      this._foamTex = [];
      this._scallops = [];
      this._t = Math.random() * 100;
      this._raf = 0;
      this._last = 0;
      this._w = 0; this._h = 0;
    }

    static get observedAttributes() { return ['tone', 'level', 'foam', 'speed', 'density', 'paused', 'bg', 'tint']; }
    attributeChangedCallback(n, _o, v) { this._set(n, v); }

    _set(n, v) {
      var c = this._cfg;
      if (v === null || v === undefined) return;
      v = String(v);
      if (n === 'tone') c.tone = TONES[v] ? v : 'lager';
      else if (n === 'level') c.level = Math.max(0, Math.min(100, parseFloat(v) || 0));
      else if (n === 'foam') c.foam = Math.max(0, parseFloat(v) || 0);
      else if (n === 'speed') c.speed = Math.max(0, isNaN(parseFloat(v)) ? 1 : parseFloat(v));
      else if (n === 'density') c.density = Math.max(0, isNaN(parseFloat(v)) ? 1 : parseFloat(v));
      else if (n === 'paused') { c.paused = (v === 'true'); this._pausedExplicit = true; }
      else if (n === 'bg') c.bg = v || 'transparent';
      else if (n === 'tint') c.tint = (v && v !== 'none') ? v : '';
      if (this._ctx) {
        this._syncBubbles();
        // when the animation loop is paused (explicitly or via prefers-reduced-motion)
        // nothing else repaints — snap the displayed level and draw once so the
        // glass still fills as drinks are logged
        if (c.paused) { this._disp = c.level; this._draw(); }
      }
    }

    connectedCallback() {
      if (!this._canvas) {
        if (getComputedStyle(this).position === 'static') this.style.position = 'relative';
        this.style.display = 'block';
        this.style.overflow = 'hidden';
        if (!this.style.height || this.getBoundingClientRect().height < 2) {
          this.style.width = '100%';
          this.style.height = '100%';
        }
        this._canvas = document.createElement('canvas');
        this._canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;';
        this.appendChild(this._canvas);
        this._ctx = this._canvas.getContext('2d');
        var self = this;
        this._ro = new ResizeObserver(function () { self._resize(); });
        this._ro.observe(this);
      }
      if (!this._pausedExplicit && window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) {
        this._cfg.paused = true;
      }
      this._resize();
      this._start();
    }

    disconnectedCallback() { cancelAnimationFrame(this._raf); this._raf = 0; }

    _resize() {
      var r = this.getBoundingClientRect();
      this._w = Math.max(1, Math.round(r.width));
      this._h = Math.max(1, Math.round(r.height));
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      this._canvas.width = this._w * dpr;
      this._canvas.height = this._h * dpr;
      this._ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // foam texture holes (fractions of band)
      this._foamTex = [];
      var holes = Math.round(this._w / 14);
      for (var i = 0; i < holes; i++) {
        this._foamTex.push({ x: Math.random(), y: 0.15 + Math.random() * 0.75, r: 1.2 + Math.random() * 3.6 });
      }
      // scallop radii along foam bottom
      this._scallops = [];
      var n = Math.ceil(this._w / 24) + 1;
      for (var j = 0; j < n; j++) this._scallops.push(6 + Math.abs(Math.sin(j * 2.61)) * 7);
      this._syncBubbles();
      this._draw();
    }

    _syncBubbles() {
      var target = Math.round((this._w * this._h) / 11000 * this._cfg.density);
      target = Math.min(90, target);
      var arr = this._bubbles;
      while (arr.length > target) arr.pop();
      while (arr.length < target) arr.push(this._newBubble(true));
    }

    _newBubble(anyY) {
      var r = 0.9 + Math.random() * 2.6;
      return {
        x: Math.random() * this._w,
        y: anyY ? Math.random() * this._h : this._h + r + Math.random() * 30,
        r: r,
        v: 14 + r * 12 + Math.random() * 10,   // px/s upward
        wob: 0.6 + Math.random() * 1.8,
        ph: Math.random() * 6.28
      };
    }

    _start() {
      if (this._raf) return;
      var self = this;
      this._last = performance.now();
      function loop(now) {
        self._raf = requestAnimationFrame(loop);
        var dt = Math.min(0.05, (now - self._last) / 1000);
        self._last = now;
        if (!self._cfg.paused) {
          self._t += dt * self._cfg.speed;
          self._step(dt * self._cfg.speed);
          self._draw();
        }
      }
      this._raf = requestAnimationFrame(loop);
    }

    _step(dt) {
      var c = this._cfg;
      // tween the displayed level toward the target so pours rise instead of jump
      if (this._disp === null) this._disp = c.level;
      var diff = c.level - this._disp;
      this._disp += diff * Math.min(1, dt * 2.2);
      if (Math.abs(diff) < 0.05) this._disp = c.level;
      this._churn = Math.min(1, Math.abs(diff) / 5);
      var surf = this._h * (1 - this._disp / 100);
      var boost = 1 + this._churn * 2;
      for (var i = 0; i < this._bubbles.length; i++) {
        var b = this._bubbles[i];
        b.y -= b.v * dt * boost;
        if (b.y < surf + 6) {
          var nb = this._newBubble(false);
          b.x = nb.x; b.y = nb.y; b.r = nb.r; b.v = nb.v; b.wob = nb.wob; b.ph = nb.ph;
        }
      }
    }

    _draw() {
      var ctx = this._ctx, w = this._w, h = this._h, c = this._cfg, t = this._t;
      if (!ctx || !w || !h) return;
      var T = TONES[c.tone];
      ctx.clearRect(0, 0, w, h);
      if (c.bg && c.bg !== 'transparent') { ctx.fillStyle = c.bg; ctx.fillRect(0, 0, w, h); }
      var lvl = this._disp === null ? c.level : this._disp;
      if (lvl <= 0) return;

      var surf = h * (1 - lvl / 100);
      var bob = Math.sin(t * 1.25) * (1.4 + (this._churn || 0) * 3.5);

      // ── liquid with wavy surface ──
      ctx.beginPath();
      ctx.moveTo(0, h + 2);
      ctx.lineTo(0, this._surfY(0, surf, t));
      for (var x = 8; x <= w; x += 8) ctx.lineTo(x, this._surfY(x, surf, t));
      ctx.lineTo(w, this._surfY(w, surf, t));
      ctx.lineTo(w, h + 2);
      ctx.closePath();
      var g = ctx.createLinearGradient(0, surf, 0, h);
      g.addColorStop(0, T.liquid[0]);
      g.addColorStop(0.45, T.liquid[1]);
      g.addColorStop(1, T.liquid[2]);
      ctx.fillStyle = g;
      ctx.fill();

      // ── bubbles ──
      var rgb = T.bubble;
      for (var i = 0; i < this._bubbles.length; i++) {
        var b = this._bubbles[i];
        if (b.y < surf + 8 || b.y > h) continue;
        var bx = b.x + Math.sin(t * b.wob + b.ph) * 3;
        var fade = Math.min(1, (b.y - surf) / 60);
        ctx.beginPath();
        ctx.arc(bx, b.y, b.r, 0, 6.2832);
        ctx.fillStyle = 'rgba(' + rgb + ',' + (0.12 + b.r * 0.07) * fade + ')';
        ctx.fill();
        if (b.r > 1.8) {
          ctx.beginPath();
          ctx.arc(bx - b.r * 0.3, b.y - b.r * 0.3, b.r * 0.32, 0, 6.2832);
          ctx.fillStyle = 'rgba(255,255,255,' + 0.28 * fade + ')';
          ctx.fill();
        }
      }

      // ── foam ──
      if (c.foam > 2) {
        var fh = Math.min(c.foam, surf + 20);
        var fy = surf - fh + bob;
        ctx.fillStyle = T.foam;
        // main band with wavy top edge
        ctx.beginPath();
        ctx.moveTo(0, this._surfY(0, surf, t) + 3);
        for (var x2 = 0; x2 <= w; x2 += 10) ctx.lineTo(x2, fy + Math.sin(x2 * 0.05 + t * 0.7) * 1.6);
        ctx.lineTo(w, this._surfY(w, surf, t) + 3);
        for (var x3 = w; x3 >= 0; x3 -= 8) ctx.lineTo(x3, this._surfY(x3, surf, t) + 3);
        ctx.closePath();
        ctx.fill();
        // scallops bulging into the liquid
        for (var s = 0; s < this._scallops.length; s++) {
          var sx = s * 24 + 12;
          var sr = this._scallops[s];
          ctx.beginPath();
          ctx.arc(sx, this._surfY(sx, surf, t) + 1, sr, 0, 6.2832);
          ctx.fill();
        }
        // texture holes
        var edgeRgb = hexToRgb(T.foamEdge);
        ctx.lineWidth = 1;
        for (var f = 0; f < this._foamTex.length; f++) {
          var ft = this._foamTex[f];
          ctx.beginPath();
          ctx.arc(ft.x * w, fy + ft.y * fh, ft.r, 0, 6.2832);
          ctx.strokeStyle = 'rgba(' + edgeRgb + ',0.5)';
          ctx.stroke();
        }
        // soft shading at foam base
        var fg = ctx.createLinearGradient(0, fy + fh * 0.55, 0, fy + fh + 6);
        fg.addColorStop(0, 'rgba(' + edgeRgb + ',0)');
        fg.addColorStop(1, 'rgba(' + edgeRgb + ',0.38)');
        ctx.fillStyle = fg;
        ctx.fillRect(0, fy + fh * 0.5, w, fh * 0.55 + 6);
        // pace tint (e.g. foam goes pink past 0.08 BAC)
        if (c.tint) {
          ctx.globalAlpha = 0.24;
          ctx.fillStyle = c.tint;
          ctx.fillRect(0, fy - 4, w, fh + 10);
          ctx.globalAlpha = 1;
        }
      }

      // ── glass highlight ──
      var hl = ctx.createLinearGradient(0, 0, w, 0);
      hl.addColorStop(0.04, 'rgba(255,255,255,0)');
      hl.addColorStop(0.10, 'rgba(255,255,255,0.07)');
      hl.addColorStop(0.20, 'rgba(255,255,255,0)');
      hl.addColorStop(0.88, 'rgba(0,0,0,0)');
      hl.addColorStop(1, 'rgba(0,0,0,0.06)');
      ctx.fillStyle = hl;
      ctx.fillRect(0, 0, w, h);
    }

    _surfY(x, surf, t) {
      return surf + Math.sin(x * 0.021 + t * 1.6) * 2.2 + Math.sin(x * 0.011 - t * 0.9) * 1.4;
    }
  }

  ['tone', 'level', 'foam', 'speed', 'density', 'paused', 'bg', 'tint'].forEach(function (k) {
    Object.defineProperty(BeerBg.prototype, k, {
      set: function (v) { this._set(k, v); },
      get: function () { return this._cfg[k]; },
      configurable: true
    });
  });

  customElements.define('beer-bg', BeerBg);
})();
