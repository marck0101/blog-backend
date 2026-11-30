// Cache em memória de respostas curtas (painel de métricas). Por instância:
// na Vercel cada função quente guarda o seu; instância nova começa vazia.
// TTL: METRICS_CACHE_TTL_MS (padrão 60s). Em teste o padrão é 0 (desligado);
// o teste liga com setTtl().
const DEFAULT_TTL_MS = 60_000;
const MAX_ENTRIES = 100;

const store = new Map(); // key -> { value, expires }
let override = null;

function ttl() {
  if (override !== null) return override;
  const env = Number(process.env.METRICS_CACHE_TTL_MS);
  if (Number.isFinite(env) && process.env.METRICS_CACHE_TTL_MS !== "" && process.env.METRICS_CACHE_TTL_MS != null) {
    return Math.max(0, env);
  }
  return process.env.NODE_ENV === "test" ? 0 : DEFAULT_TTL_MS;
}

function get(key) {
  const hit = store.get(key);
  if (!hit) return undefined;
  if (hit.expires <= Date.now()) {
    store.delete(key);
    return undefined;
  }
  return hit.value;
}

function set(key, value) {
  const t = ttl();
  if (t <= 0) return;
  if (store.size >= MAX_ENTRIES) store.delete(store.keys().next().value);
  store.set(key, { value, expires: Date.now() + t });
}

const clear = () => store.clear();
const setTtl = (ms) => {
  override = ms;
};

module.exports = { get, set, clear, setTtl };
