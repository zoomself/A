import { THEME_VARS_KEY } from "@/lib/theme/types";

const SCRIPT = `
(function(){
  try {
    var raw = localStorage.getItem(${JSON.stringify(THEME_VARS_KEY)});
    if (!raw) return;
    var vars = JSON.parse(raw);
    function parse(hex){
      if (!hex) return null;
      var rawHex = String(hex).trim().replace('#','');
      if (rawHex.length === 3) rawHex = rawHex[0]+rawHex[0]+rawHex[1]+rawHex[1]+rawHex[2]+rawHex[2];
      if (!/^[0-9a-fA-F]{6}$/.test(rawHex)) return null;
      return [parseInt(rawHex.slice(0,2),16), parseInt(rawHex.slice(2,4),16), parseInt(rawHex.slice(4,6),16)];
    }
    function channel(v){ var s=v/255; return s<=0.04045 ? s/12.92 : Math.pow((s+0.055)/1.055, 2.4); }
    function lum(hex){
      var rgb = parse(hex);
      if (!rgb) return null;
      return 0.2126*channel(rgb[0]) + 0.7152*channel(rgb[1]) + 0.0722*channel(rgb[2]);
    }
    function ratio(a,b){
      var left = lum(a), right = lum(b);
      if (left==null || right==null) return null;
      var lighter = Math.max(left,right), darker = Math.min(left,right);
      return (lighter+0.05)/(darker+0.05);
    }
    function readable(fg, bg, min){
      var current = ratio(fg, bg);
      if (current != null && current >= (min || 4.5)) return fg;
      var bgLum = lum(bg);
      if (bgLum == null) return fg;
      var dark = '#111111', light = '#ffffff';
      var darkRatio = ratio(dark, bg) || 0;
      var lightRatio = ratio(light, bg) || 0;
      return darkRatio >= lightRatio ? dark : light;
    }
    function px(value, fallback){
      var raw = String(value || '').trim();
      var match = raw.match(/-?[\\d.]+/);
      if (!match) return fallback;
      var amount = Number(match[0]);
      if (!isFinite(amount)) return fallback;
      return /rem$/i.test(raw) ? amount * 16 : amount;
    }
    function clampPx(value, min, max, fallback){
      var next = Math.min(max, Math.max(min, px(value, fallback)));
      return next + 'px';
    }
    function sanitizeRadius(value, fallback){
      var raw = String(value || '').trim();
      if (!raw) return fallback;
      if (raw === '50%' || raw === '9999px' || raw === '999px') return '9999px';
      var amount = px(raw, NaN);
      if (!isFinite(amount) || amount < 0) return fallback;
      if (amount >= 24) return '9999px';
      return amount + 'px';
    }
    function withCjk(stack, serif){
      var raw = String(stack || '').trim();
      var fallback = serif ? '"Songti SC", "STSong", "SimSun", "Noto Serif SC"' : '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC"';
      if (!raw) return fallback + (serif ? ', serif' : ', sans-serif');
      if (/PingFang SC|Microsoft YaHei|Noto Sans SC|Songti SC|SimSun/i.test(raw)) return raw;
      if (serif || (/serif/i.test(raw) && !/sans-serif/i.test(raw))) {
        return raw.replace(/,?\\s*serif\\s*$/i, '') + ', ' + fallback + ', serif';
      }
      return raw.replace(/,?\\s*sans-serif\\s*$/i, '') + ', ' + fallback + ', sans-serif';
    }
    if (vars['--canvas'] && vars['--ink']) vars['--ink'] = readable(vars['--ink'], vars['--canvas']);
    if (vars['--canvas'] && vars['--body']) vars['--body'] = vars['--ink'];
    if (vars['--primary'] && vars['--on-primary']) vars['--on-primary'] = readable(vars['--on-primary'], vars['--primary']);
    if (vars['--canvas'] && vars['--primary']) vars['--primary-readable'] = readable(vars['--primary'], vars['--canvas']);
    if (vars['--nav-bg'] && vars['--nav-ink']) vars['--nav-ink'] = readable(vars['--nav-ink'], vars['--nav-bg']);
    if (vars['--surface-tile-1'] && vars['--on-dark']) vars['--body-on-dark'] = readable(vars['--body-on-dark'] || vars['--on-dark'], vars['--surface-tile-1']);
    if (vars['--ink'] && vars['--on-dark']) vars['--on-dark'] = readable(vars['--on-dark'], vars['--ink']);
    vars['--body-size'] = clampPx(vars['--body-size'], 14, 18, 16);
    vars['--hero-size'] = clampPx(vars['--hero-size'], 32, 64, 48);
    vars['--btn-size'] = clampPx(vars['--btn-size'], 13, 18, 16);
    vars['--btn-hero-size'] = clampPx(vars['--btn-hero-size'], 14, 20, 18);
    vars['--btn-pad-y'] = clampPx(vars['--btn-pad-y'], 8, 20, 11);
    vars['--btn-pad-x'] = clampPx(vars['--btn-pad-x'], 14, 32, 22);
    vars['--btn-hero-pad-y'] = clampPx(vars['--btn-hero-pad-y'], 8, 22, 14);
    vars['--btn-hero-pad-x'] = clampPx(vars['--btn-hero-pad-x'], 16, 36, 28);
    vars['--radius-btn'] = sanitizeRadius(vars['--radius-btn'], '8px');
    vars['--radius-card'] = sanitizeRadius(vars['--radius-card'], '12px');
    vars['--radius-input'] = sanitizeRadius(vars['--radius-input'], '8px');
    vars['--control-height'] = '36px';
    vars['--font-body'] = withCjk(vars['--font-body'], /serif/i.test(String(vars['--font-body']||'')) && !/sans-serif/i.test(String(vars['--font-body']||'')));
    vars['--font-display'] = withCjk(vars['--font-display'], /serif/i.test(String(vars['--font-display']||'')) && !/sans-serif/i.test(String(vars['--font-display']||'')));
    var root = document.documentElement;
    Object.keys(vars).forEach(function(key){ root.style.setProperty(key, vars[key]); });
    var prefRaw = localStorage.getItem('chengshi.theme');
    if (prefRaw) {
      var pref = JSON.parse(prefRaw);
      if (pref.brand) root.dataset.brand = pref.brand;
      if (pref.mode) {
        root.dataset.mode = pref.mode;
        root.style.colorScheme = pref.mode;
      }
    }
  } catch (e) {}
})();
`;

export function ThemeBootScript() {
  return <script dangerouslySetInnerHTML={{ __html: SCRIPT }} />;
}
