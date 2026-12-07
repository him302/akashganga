/*
 * Corner readouts for the arrival on Titan, computed live from the descent:
 *
 *   gravity      g = GM / (R + h)^2, with Titan's real mass and radius
 *   pressure     barometric: P = P0 exp(-h / H), Titan's real surface pressure
 *   temperature  a layered profile (troposphere lapse rate, stratosphere,
 *                mesosphere, thermosphere) over a terraformed, Earth-like surface
 *   density      ideal gas, nitrogen air: rho = P / (R_N2 T)
 *   velocity     terminal velocity of a suited body: v = sqrt(2 m g / (rho Cd A)),
 *                capped by the entry speed in the thin upper air
 *   humidity     relative humidity, highest by the waterfall, falling off aloft
 *   dew point    Magnus formula
 *   wind         gusts at the surface, jet stream aloft
 *
 * (Titan's real surface is about -179 C; in this story it has been made Earth-like.)
 */
const GM = 8.978e12; // m^3/s^2
const R_TITAN = 2574730; // m
const P0 = 146.7; // kPa
const SCALE_H = 20000; // m
const R_N2 = 296.8; // J/(kg K)
const MASS = 140; // astronaut + suit, kg
const CDA = 0.75; // drag area, belly-down, m^2
const T_SURF = 18.5; // C, terraformed

function temperature(h) {
  const km = h / 1000;
  if (km < 12) return T_SURF - 6.5 * km;
  const tropo = T_SURF - 78;
  if (km < 20) return tropo;
  if (km < 50) return tropo + (km - 20) * 2.2;
  if (km < 85) return tropo + 66 - (km - 50) * 2.6;
  return tropo + 66 - 91 + (km - 85) * 4.5; // thermosphere: heated by the sun
}

const fmt = (v, d = 1) => (Math.abs(v) < 1e-9 ? 0 : v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

export class TitanHud {
  constructor() {
    const el = document.createElement('div');
    el.className = 'titan-hud';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = `
      <div class="titan-hud__c titan-hud__tl">
        <strong>TITAN</strong><span>Moon of Jupiter</span>
        <dl><dt>Position</dt><dd data-k="pos"></dd><dt>Local time</dt><dd data-k="clock"></dd></dl>
      </div>
      <div class="titan-hud__c titan-hud__tr">
        <em data-k="phase"></em>
        <dl><dt>Altitude</dt><dd data-k="alt"></dd><dt>Velocity</dt><dd data-k="vel"></dd></dl>
      </div>
      <div class="titan-hud__c titan-hud__bl">
        <dl><dt>Gravity</dt><dd data-k="g"></dd><dt>Pressure</dt><dd data-k="pres"></dd><dt>Air density</dt><dd data-k="rho"></dd></dl>
      </div>
      <div class="titan-hud__c titan-hud__br">
        <dl><dt>Temperature</dt><dd data-k="temp"></dd><dt>Humidity</dt><dd data-k="rh"></dd><dt>Dew point</dt><dd data-k="dew"></dd><dt>Wind</dt><dd data-k="wind"></dd></dl>
      </div>`;
    document.body.appendChild(el);
    this.el = el;
    this.f = {};
    el.querySelectorAll('[data-k]').forEach((n) => (this.f[n.dataset.k] = n));
    this.last = 0;
    this.shown = false;
    // hide when this world stops updating (scrolled back to the previous world)
    setInterval(() => {
      if (this.shown && performance.now() - this.last > 400) this._show(false);
    }, 250);
  }

  _show(on) {
    this.shown = on;
    this.el.classList.toggle('is-on', on);
  }

  _set(k, v) {
    const n = this.f[k];
    if (n && n.textContent !== v) n.textContent = v;
  }

  update({ p, alt, phase, slow, rate, time, walking, pos, falls }) {
    this.last = performance.now();
    const on = p > -0.07 && p < 0.985;
    if (on !== this.shown) this._show(on);
    if (!on) return;

    const h = alt;
    const g = GM / (R_TITAN + h) ** 2;
    const P = P0 * Math.exp(-h / SCALE_H);
    const T = temperature(h) + Math.sin(time * 0.05) * 0.15;
    const TK = T + 273.15;
    const rho = (P * 1000) / (R_N2 * TK);
    // terminal velocity (belly-down), capped by the entry speed in the thin air
    let v = Math.min(Math.sqrt((2 * MASS * g) / Math.max(rho * CDA, 1e-9)), 1850);
    if (phase === 'ORBIT') v = 1210 + Math.sin(time * 0.1) * 2; // drifting in orbit
    if (phase === 'TOUCHDOWN') v *= rate * Math.min(1, h / 2 + 0.05); // slowing in the last metres
    if (phase.startsWith('SURFACE')) v = walking * 1.15;
    // humidity: misty by the falls, drying out aloft
    const dFalls = Math.hypot(pos.x - falls.x, pos.z - falls.z);
    const rhSurf = 58 + 26 * Math.exp(-dFalls / 380) + Math.sin(time * 0.07) * 1.2;
    const rh = Math.max(0.5, rhSurf * Math.exp(-h / 2600) * (h > 15000 ? 0 : 1));
    const gam = Math.log(rh / 100) + (17.62 * T) / (243.12 + T);
    const dew = (243.12 * gam) / (17.62 - gam);
    const gust = 2.6 + 1.4 * Math.sin(time * 0.9) * Math.sin(time * 0.37 + 1) + 0.4 * Math.sin(time * 2.3);
    const wind = h < 50 ? gust : Math.min(48, 6 + h / 400) + Math.sin(time * 0.4) * 2;

    this._set('phase', phase + (slow > 0.5 ? '  ·  SLOW ×' + Math.round(1 / rate) : ''));
    this._set('pos', '12.47° N  ·  47.92° W');
    const mins = 9 * 60 + 12 + Math.floor(time / 6);
    this._set('clock', `${String(Math.floor(mins / 60) % 24).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')} TST`);
    this._set('alt', h >= 10000 ? fmt(h / 1000, 1) + ' km' : fmt(h, h < 20 ? 1 : 0) + ' m');
    this._set('vel', v >= 1000 ? fmt(v / 1000, 2) + ' km/s' : fmt(v, 1) + ' m/s');
    this._set('g', fmt(g, 3) + ' m/s²  ·  ' + fmt(g / 9.80665, 3) + ' g');
    this._set('pres', P >= 1 ? fmt(P, 1) + ' kPa' : fmt(P * 1000, 1) + ' Pa');
    this._set('rho', rho >= 0.01 ? fmt(rho, 3) + ' kg/m³' : fmt(rho * 1000, 3) + ' g/m³');
    this._set('temp', fmt(T, 1) + ' °C');
    this._set('rh', h > 15000 ? '0 %' : fmt(rh, 0) + ' %');
    this._set('dew', h > 15000 ? '—' : fmt(dew, 1) + ' °C');
    this._set('wind', fmt(wind, 1) + ' m/s');
  }
}
