// Previsão do tempo pela Open-Meteo (gratuita, sem chave). Só a cidade ou as coordenadas saem do aparelho.
const KEY = 'of-wx-loc', CACHE = 'of-wx';
const ls = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch { } } };

export const getLoc = () => ls.get(KEY, null);
export const setLoc = loc => { ls.set(KEY, loc); ls.set(CACHE, null) };

export function locate() {
  return new Promise((ok, no) => {
    if (!navigator.geolocation) return no(new Error('sem localização neste navegador'));
    navigator.geolocation.getCurrentPosition(p => ok({ lat: +p.coords.latitude.toFixed(2), lon: +p.coords.longitude.toFixed(2), name: 'Sua localização' }), () => no(new Error('localização negada')), { timeout: 10000, maximumAge: 36e5 });
  });
}
export async function findCity(q) {
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=pt&format=json&name=${encodeURIComponent(q)}`);
  const c = (await r.json()).results?.[0]; if (!c) throw new Error('cidade não encontrada');
  return { lat: +c.latitude.toFixed(2), lon: +c.longitude.toFixed(2), name: [c.name, c.admin1].filter(Boolean).join(', ') };
}
// { 'AAAA-MM-DD': { code, max, min, rain } } para os próximos 7 dias; guarda por 3 horas
export async function forecast(loc) {
  if (!loc) return null;
  const c = ls.get(CACHE, null);
  if (c && c.lat === loc.lat && c.lon === loc.lon && Date.now() - c.at < 3 * 36e5) return c.days;
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=7`);
  if (!r.ok) throw new Error('previsão indisponível');
  const d = (await r.json()).daily, days = {};
  d.time.forEach((t, i) => days[t] = { code: d.weather_code[i], max: d.temperature_2m_max[i], min: d.temperature_2m_min[i], rain: d.precipitation_probability_max?.[i] ?? 0 });
  ls.set(CACHE, { lat: loc.lat, lon: loc.lon, at: Date.now(), days });
  return days;
}
// mesmo vocabulário do filtro de clima das peças
export const climOf = w => !w ? 'Qualquer' : w.max >= 26 ? 'Calor' : w.max <= 19 || w.min <= 11 ? 'Frio' : 'Qualquer';
export function wx(code) {
  if (code === 0) return { icon: '☀️', text: 'Céu limpo' };
  if (code <= 2) return { icon: '🌤️', text: 'Poucas nuvens' };
  if (code === 3) return { icon: '☁️', text: 'Nublado' };
  if (code <= 48) return { icon: '🌫️', text: 'Neblina' };
  if (code <= 57) return { icon: '🌦️', text: 'Garoa' };
  if (code <= 67 || (code >= 80 && code <= 82)) return { icon: '🌧️', text: 'Chuva' };
  if (code <= 77 || code === 85 || code === 86) return { icon: '❄️', text: 'Neve' };
  return { icon: '⛈️', text: 'Tempestade' };
}
