'use strict';
/*
 * Formato do estado e dados iniciais.
 *
 * IMPORTANTE: nada aqui foi inventado. Os textos e números iniciais da casa
 * (seed.json) são os que o proprietário preencheu no painel. O que não foi
 * informado continua vazio e fica oculto no site.
 */
const seed = require('./seed.json');

const DEFAULT_PRICING = {
  weekdayRate: null,      // diária de domingo a quinta
  weekendRate: null,      // diária de sexta e sábado
  weekendNights: [5, 6],  // 5 = sexta, 6 = sábado (noites)
  cleaningFee: 0,
  includedGuests: null,   // hóspedes incluídos na diária
  extraGuestFee: 0,       // por hóspede extra, por noite
  discounts: [],          // [{ minNights: 7, percent: 10 }]
  minNights: 1,
  holdHours: 0,           // retenção temporária de datas para solicitações (0 = desativada)
};

const DEFAULT_PHOTOS = [
  ['18-varanda-rede-ceu.jpg', 'varanda', 'Rede na varanda, com vista para o vale', 1],
  ['09-porta-varanda-vista.jpg', 'varanda', 'Portas abertas para a varanda e a mata', 0],
  ['01-varanda-vista-gramado.jpg', 'varanda', 'Da varanda: gramado, cerca-viva e as serras', 0],
  ['07-varanda-rede-chuva.jpg', 'varanda', 'Varanda coberta do sótão, com rede', 0],
  ['19-janela-vista.jpg', 'varanda', 'Janela em arco emoldurando a paisagem', 0],
  ['02-portao-entrada.jpg', 'externa', 'Portão de entrada da casa', 0],
  ['11-fachada-sobrado.jpg', 'externa', 'Sobrado em tijolinho com varandas', 0],
  ['15-fachada-chale.jpg', 'externa', 'Casa em tijolinho com portão de madeira', 0],
  ['20-gramado-cachorro.jpg', 'externa', 'Gramado cercado e muito céu', 0],
  ['10-mesa-externa.jpg', 'externa', 'Ao ar livre, com a serra ao fundo', 0],
  ['08-sala-jantar-escada.jpg', 'sala', 'Sala de jantar com pé-direito alto', 0],
  ['04-sala-jantar.jpg', 'sala', 'Mesa de mármore para seis pessoas', 0],
  ['05-mesa-posta-janela.jpg', 'sala', 'Mesa posta com vista pela janela', 0],
  ['03-sala-jantar-alto.jpg', 'sala', 'Sala de jantar vista do mezanino', 0],
  ['06-sala-tv.jpg', 'sala', 'Sala de TV com janela para a mata', 0],
  ['16-cozinha-pia-fogao.jpg', 'cozinha', 'Cozinha com fogão e utensílios', 0],
  ['17-cozinha-corredor.jpg', 'cozinha', 'Cozinha integrada à sala de jantar', 0],
  ['13-quarto-sotao-varanda.jpg', 'quartos', 'Quarto no sótão com acesso à varanda', 0],
  ['14-quarto-sotao-tv.jpg', 'quartos', 'Quarto no sótão com TV', 0],
  ['12-quarto-casal-solteiro.jpg', 'quartos', 'Quarto com cama de casal e de solteiro', 0],
];

const clone = (x) => JSON.parse(JSON.stringify(x));

function initialState() {
  const photos = DEFAULT_PHOTOS.map(([file, category, caption, hero], i) => ({
    id: i + 1, file: '/fotos/' + file, category, caption, sort: i, is_hero: hero,
  }));
  return {
    version: 1,
    seq: { photos: photos.length },
    settings: {
      property: clone(seed.property),
      pricing: { ...DEFAULT_PRICING, ...clone(seed.pricing || {}) },
    },
    admins: [],
    sessions: [],
    customers: [],
    bookings: [],
    payments: [],
    history: [],
    blocks: [],
    priceRules: [],
    photos,
    limits: {},          // tentativas de login e limite do formulário público
  };
}

// Próximo id sequencial de uma "tabela"
function nextId(st, table) {
  st.seq = st.seq || {};
  st.seq[table] = (st.seq[table] || 0) + 1;
  return st.seq[table];
}

// Data/hora em UTC no formato "AAAA-MM-DD HH:MM:SS"
function nowSql() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

// Limites por chave (IP): janela de tempo + contador
function limitReached(st, key, max, windowMs) {
  const l = st.limits && st.limits[key];
  return !!(l && Date.now() - l.start <= windowMs && l.n >= max);
}
function limitHit(st, key, windowMs) {
  st.limits = st.limits || {};
  const now = Date.now();
  for (const [k, v] of Object.entries(st.limits)) if (now - v.start > 24 * 3600 * 1000) delete st.limits[k];
  const l = st.limits[key];
  if (!l || now - l.start > windowMs) st.limits[key] = { start: now, n: 1 };
  else l.n += 1;
}
function limitClear(st, key) { if (st.limits) delete st.limits[key]; }

module.exports = { initialState, nextId, nowSql, limitReached, limitHit, limitClear, DEFAULT_PRICING };
