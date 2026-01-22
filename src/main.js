import './style.css';

/**
 * Controle de Guias / Remessas
 * - Importa GUIAS (detalhado) e SADT (status)
 * - Cruza por critérios selecionáveis (1 a 4 campos)
 * - Mostra TODOS os registros do SADT, mesmo sem remessa
 * - Recalcula total/pago/falta
 * - LocalStorage + JSON import/export
 */

const STORAGE_KEY = 'guias_modal_state_v8';

const els = {
  btnOpenGuias: document.getElementById('btnOpenGuias'),
  btnOpenSadt: document.getElementById('btnOpenSadt'),
  btnCloseModal: document.getElementById('btnCloseModal'),
  btnImport: document.getElementById('btnImport'),
  btnClearPaste: document.getElementById('btnClearPaste'),
  btnExportAll: document.getElementById('btnExportAll'),
  btnExportGuias: document.getElementById('btnExportGuias'),
  btnExportSadt: document.getElementById('btnExportSadt'),

  btnImportJson: document.getElementById('btnImportJson'),
  fileImport: document.getElementById('fileImport'),
  btnClear: document.getElementById('btnClear'),
  btnClearGuias: document.getElementById('btnClearGuias'),
  btnClearSadt: document.getElementById('btnClearSadt'),

  modal: document.getElementById('modal'),
  modalTitle: document.getElementById('modalTitle'),
  modalHint: document.getElementById('modalHint'),
  modalDiag: document.getElementById('modalDiag'),
  pasteArea: document.getElementById('pasteArea'),

  toast: document.getElementById('toast'),
  kpiTotal: document.getElementById('kpiTotal'),
  kpiPago: document.getElementById('kpiPago'),
  kpiFalta: document.getElementById('kpiFalta'),
  statusCounts: document.getElementById('statusCounts'),
  situacaoCounts: document.getElementById('situacaoCounts'),

  search: document.getElementById('search'),
  countGuias: document.getElementById('countGuias'),
  countSadt: document.getElementById('countSadt'),

  tblRemessasBody: document.querySelector('#tblRemessas tbody'),
  tblGuiasBody: document.querySelector('#tblGuias tbody'),
  tblSadtBody: document.querySelector('#tblSadt tbody'),

  matchBtn: document.getElementById('matchBtn'),
  matchMenu: document.getElementById('matchMenu'),

  dropZone: document.getElementById('dropZone'),
};

const state = {
  mode: 'guias', // 'guias' | 'sadt'
  matchFields: ['guia'], // 1..4: guia | nome | remessa | exame
  guias: [], // {guia, remessa, nome, exame, valor, fonte, situacao, status, data}
  sadt: [],  // {guia, nome, situacao, status, remessa, lote, data}
};

const FIELD_LABEL = {
  guia: 'Nº Guia',
  nome: 'Nome',
  remessa: 'Remessa',
  exame: 'Exame',
};

function matchLabel(fields) {
  const f = Array.isArray(fields) && fields.length ? fields : ['guia'];
  return f.map(k => FIELD_LABEL[k] || k).join(' + ');
}

// ---------- Utils

function showToast(msg) {
  els.toast.textContent = msg || '';
}

function stripDiacritics(str) {
  return (str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function norm(str) {
  return stripDiacritics(String(str || '')).toLowerCase().trim();
}

function normLoose(str) {
  // More tolerant normalization for free-text (e.g., exame) so small punctuation/spacing differences still match.
  return norm(str)
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function fmtBRL(v) {
  const n = Number(v || 0);
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function escapeHtml(x) {
  return String(x ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseBRL(s) {
  const t = String(s || '').trim();
  // 1) Com "R$" (mais seguro)
  let m = t.match(/R\$\s*([\d\.]+,\d{2})/i);
  // 2) Sem "R$" mas com vírgula (ex.: "93,86")
  if (!m) m = t.match(/([\d\.]+,\d{2})/);
  const raw = m ? m[1] : null;
  if (!raw) return null;
  const normalized = raw.replace(/\./g, '').replace(',', '.');
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

function extractGuia(s) {
  // Nº Guia varia bastante entre portais/relatórios.
  // Regra: tentar pegar um número NO INÍCIO do texto/célula (evita capturar ANS/CPF/etc no meio).
  // Aceita 5-12 dígitos.
  const t = String(s || '').trim();
  if (!t) return '';

  // Exemplos: "2376465537", "GUIA - 2376465537", "GUIA  - 2376465537"
  let m = t.match(/^(?:GUIA\s*-?\s*)?(\d{5,12})\b/i);
  if (m) return m[1];

  // Fallback: se começar com número, usa o primeiro token numérico.
  m = t.match(/^(\d{5,12})\b/);
  if (m) return m[1];

  return '';
}

function extractRemessaLike(s) {
  // Remessa costuma ter 7 dígitos (ex.: 3752442). Aceita 6-8.
  const m = String(s || '').match(/\b\d{6,8}\b/);
  return m ? m[0] : '';
}

function pickBestGuia(cells, line) {
  // Heurística para NÃO pegar números errados (ANS, item, etc.).
  // 1) Preferir números 9-12 dígitos (normalmente Documento/Nº Guia).
  // 2) Se não existir, aceitar 7-8 dígitos.
  // 3) Em empate, usa o que mais se repete na linha; depois o mais longo; depois o que aparece primeiro.
  const full = String(line || '');
  const candidates = [];
  const pushFrom = (s) => {
    const t = String(s || '');
    for (const m of t.matchAll(/\b\d{7,12}\b/g)) {
      candidates.push(m[0]);
    }
  };
  for (const c of (cells || [])) pushFrom(c);
  pushFrom(full);
  if (!candidates.length) return '';

  const counts = new Map();
  for (const m of full.matchAll(/\b\d{7,12}\b/g)) {
    counts.set(m[0], (counts.get(m[0]) || 0) + 1);
  }

  const uniq = [...new Set(candidates)];
  const prefer = (minLen) => {
    const list = uniq.filter(x => x.length >= minLen && x.length <= 12);
    if (!list.length) return null;
    list.sort((a, b) => {
      const ca = counts.get(a) || 0;
      const cb = counts.get(b) || 0;
      if (cb !== ca) return cb - ca;
      if (b.length !== a.length) return b.length - a.length;
      return full.indexOf(a) - full.indexOf(b);
    });
    return list[0];
  };

  return prefer(9) || prefer(7) || '';
}

function extractGuiaFromLineStart(line) {
  const t = String(line || '').trim();
  const m = t.match(/^(?:GUIA\s*-?\s*)?(\d{5,12})\b/i);
  return m ? m[1] : '';
}

function digitsOnly(s) {
  return String(s || '').replace(/\D/g, '');
}

function parseDateBR(s) {
  const m = String(s || '').match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (!m) return '';
  const dd = m[1].padStart(2, '0');
  const mm = m[2].padStart(2, '0');
  const yyyy = m[3];
  return `${yyyy}-${mm}-${dd}`;
}

function extractFirstDate(s) {
  return parseDateBR(s);
}

function splitSmart(line) {
  const t = String(line || '').trim();
  if (!t) return [];
  if (t.includes('\t')) {
    return t.split('\t').map(x => x.trim());
  }
  // Portal/relatório: tenta por 2+ espaços
  return t.split(/\s{2,}/g).map(x => x.trim()).filter(Boolean);
}

function isStatusFinal(s) {
  const v = norm(s);
  return v === 'pago' || v === 'em auditoria' || v === 'cancelada' || v === 'devolvida' || v === 'em análise' || v === 'em analise';
}

function emojiForStatus(status) {
  const s = norm(status);
  if (!s) return '⚪';
  if (s === 'pago') return '🟢';
  if (s === 'em auditoria') return '🟡';
  // demais
  return '🔴';
}

function statusRank(status) {
  const s = norm(status);
  if (s === 'pago') return 3;
  if (s === 'em auditoria') return 2;
  if (!s) return 0;
  return 1;
}

function buildKey(obj, fields) {
  const parts = [];
  for (const f of fields) {
    let v = '';
    if (f === 'guia') v = digitsOnly(obj.guia);
    else if (f === 'remessa') v = digitsOnly(obj.remessa);
    else if (f === 'nome') v = norm(obj.nome);
    else if (f === 'exame') v = normLoose(obj.exame);
    else if (f === 'data') v = String(obj.data || '').trim();
    if (!v) return null; // se algum campo exigido estiver vazio, não cruza
    parts.push(`${f}:${v}`);
  }
  return parts.join('|');
}

function pickBestName(cells) {
  // pega o primeiro campo que parece nome (2+ palavras, letras, sem dígitos)
  for (const c of cells) {
    const cc = String(c || '').trim();
    if (!cc) continue;
    if (/\d/.test(cc)) continue;
    const n = norm(cc);
    if (n.includes('sadt')) continue;
    if (n.startsWith('guia')) continue;
    if (n.includes('remessa')) continue;
    if (n === 'pago' || n === 'em auditoria' || n === 'cancelada' || n === 'devolvida' || n === 'em analise' || n === 'em análise') continue;
    if (cc.split(/\s+/).length < 2) continue;
    if (cc.length < 8) continue;
    return cc;
  }

  return '';
}

function pickSituacao(cells) {
  const candidates = cells.filter(Boolean);
  for (let i = candidates.length - 1; i >= 0; i--) {
    const c = candidates[i];
    if (/\bGuia\b/i.test(c) || /Cancelad/i.test(c) || /Devolvid/i.test(c) || /edi\u00e7\u00e3o/i.test(c) || /cobran\u00e7a/i.test(c) || /anexada/i.test(c)) {
      return c;
    }
  }
  return '';
}

// ---------- Parsing

function parseSadtLine(line) {
  const cells = splitSmart(line);
  if (cells.length === 0) return null;

  // precisa ter pelo menos um número de guia
  const guia = pickBestGuia(cells, line) || extractGuia(cells[1] || cells[0] || '');
  if (!guia) return null;

  const nonEmpty = cells.filter(x => String(x).trim() !== '');
  let status = nonEmpty[nonEmpty.length - 1] || '';
  let situacao = nonEmpty[nonEmpty.length - 2] || '';

  if (!isStatusFinal(status)) {
    // se o "status" não for status final, assume que não tem status e o último é situação
    situacao = status;
    status = '';
  }

  // nome geralmente é a 4a coluna, mas pode variar
  const nome = (cells[3] && !/\d/.test(cells[3])) ? cells[3] : pickBestName(cells);

  // remessa / lote podem estar vazios - mas queremos registrar se existirem
  // remessa: tenta uma coluna que pareça (6-8 dígitos) e não seja guia
  let remessa = '';
  let lote = '';
  for (const c of cells) {
    const num = String(c || '').trim();
    if (!/^\d+$/.test(num)) continue;
    if (num === guia) continue;
    if (num.length >= 6 && num.length <= 8) {
      if (!remessa) remessa = num;
      else if (!lote && num !== remessa) lote = num;
    }
    if (num.length === 8 && !lote && num !== guia) {
      lote = num;
    }
  }

  const data = extractFirstDate(line);

  // Alguns recortes do SADT incluem o texto do exame; capturamos o melhor candidato.
  const ignore = new Set([
    norm(nome),
    norm(situacao),
    norm(status),
    '12 - sp / sadt',
    'sadt',
    'feminino',
    'masculino',
    'ocupacional',
  ]);
  let exame = '';
  for (const c of cells) {
    const t = String(c || '').trim();
    if (!t || t.length < 8) continue;
    if (/^\d+$/.test(t)) continue;
    if (/(\d{1,2}\/\d{1,2}\/\d{4})|(\d{4}-\d{2}-\d{2})/.test(t)) continue;
    const n = norm(t);
    if (!/[a-z]/.test(n)) continue;
    if (ignore.has(n)) continue;
    // evita capturar rótulos muito genéricos do portal
    if (/^registro\s*ans:?$/i.test(t)) continue;
    if (t.length > exame.length) exame = t;
  }

  return {
    guia,
    nome,
    situacao,
    status,
    remessa,
    lote,
    data,
    exame,
  };
}

function parseGuiasLine(line) {
  const cells = splitSmart(line);
  if (cells.length === 0) return null;

  // Formato típico (export do Excel/portal) com colunas fixas.
  // Quando existe, preferimos índices fixos para não confundir números de outras colunas.
  if (cells.length >= 24) {
    const guia = pickBestGuia(cells, line) || extractGuia(cells[0] || '') || extractGuiaFromLineStart(line);
    if (!guia) return null;

    const remessaCell = String(cells[2] || '').trim();
    const remessa = /^\d{4,12}$/.test(remessaCell) ? remessaCell : '';

    const nome = String(cells[9] || '').trim() || pickBestName(cells);
    const situacao = String(cells[1] || '').trim();

    const data = extractFirstDate(String(cells[7] || cells[25] || line));

    let fonte = String(cells[21] || '').trim().toUpperCase();
    if (fonte !== 'GEAP' && fonte !== 'CNEN') {
      fonte = '';
      for (const c of cells) {
        const up = String(c || '').trim().toUpperCase();
        if (up === 'GEAP' || up === 'CNEN') { fonte = up; break; }
      }
    }

    let valor = parseBRL(String(cells[20] || ''));
    if (valor === null) valor = parseBRL(line);
    if (valor === null) valor = 0;

    const exame =
      String(cells[23] || '').trim() ||
      String(cells[22] || '').trim() ||
      String(cells[18] || '').trim();

    return {
      guia,
      remessa,
      nome,
      exame,
      valor,
      fonte,
      situacao,
      status: '',
      data,
    };
  }

  const guia = pickBestGuia(cells, line) || extractGuia(cells[0] || '') || extractGuiaFromLineStart(line);
  if (!guia) return null;

  // remessa costuma ser a 3ª coluna no export do portal
  let remessa = '';
  if (cells[2] && /^\d{6,8}$/.test(cells[2])) remessa = cells[2];
  if (!remessa) {
    for (const c of cells) {
      const num = String(c || '').trim();
      if (/^\d{6,8}$/.test(num) && num !== guia) {
        remessa = num;
        break;
      }
    }
  }

  const data = extractFirstDate(line);

  // Nome costuma ser a 10ª coluna
  let nome = '';
  if (cells[9] && !/\d/.test(cells[9])) nome = cells[9];
  if (!nome) nome = pickBestName(cells);

  // Fonte (GEAP/CNEN)
  let fonte = '';
  for (const c of cells) {
    const up = String(c || '').trim().toUpperCase();
    if (up === 'GEAP' || up === 'CNEN') {
      fonte = up;
      break;
    }
  }

  // Situação: normalmente vem na 2ª coluna
  let situacao = '';
  if (cells[1] && /Guia/i.test(cells[1])) situacao = cells[1];
  if (!situacao) situacao = pickSituacao(cells);

  // Valor
  let valor = parseBRL(cells.join(' '));
  if (valor === null) valor = 0;

  // Exame/Descrição: tenta pegar um texto mais longo que não seja nome/situação
  let exame = '';
  const ignore = new Set([
    norm(nome),
    norm(situacao),
    'feminino',
    'masculino',
    'geap',
    'cnen',
  ]);
  const textCandidates = cells
    .map(c => String(c || '').trim())
    .filter(c => c && c.length >= 8 && !/^\d+[\d\/\-\.]*$/.test(c))
    .filter(c => !ignore.has(norm(c)))
    .filter(c => !/R\$\s*[\d\.]+,\d{2}/i.test(c));
  if (textCandidates.length) {
    // pega o mais longo
    exame = textCandidates.sort((a,b) => b.length - a.length)[0];
  }

  return {
    guia,
    remessa,
    nome,
    exame,
    valor,
    fonte,
    situacao,
    status: '',
    data,
  };
}

function splitRecordsIfSingleLine(text) {
  const t = String(text || '').trim();
  if (!t) return [];
  if (t.includes('\n')) return t.replace(/\r/g,'').split('\n');

  // Se veio tudo em uma linha, tenta quebrar apenas por marcadores textuais estáveis.
  // IMPORTANTE: não usar marcador numérico (\b\d+\b) aqui, porque isso gera
  // centenas de pontos de corte e trava o app em colagens grandes.
  const markers = [];
  const re = /(12\s*-\s*SP\s*\/\s*SADT|GUIA\s*-?)/gi;
  let m;
  while ((m = re.exec(t)) !== null) {
    markers.push(m.index);
  }
  if (markers.length <= 1) return [t];

  // corta por mudanças relevantes (evita cortar dentro de um mesmo registro tabulado)
  const parts = [];
  for (let i=0;i<markers.length;i++) {
    const start = markers[i];
    const end = markers[i+1] ?? t.length;
    const chunk = t.slice(start, end).trim();
    if (chunk) parts.push(chunk);
  }
  return parts;
}

// ---------- Import logic

function importGuias(text) {
  const lines = splitRecordsIfSingleLine(text).map(l => l.trim()).filter(Boolean);
  let parsed = [];
  for (const line of lines) {
    // ignora linhas de cabeçalho
    if (/N\u00ba\s*Guia/i.test(line) && /Operadora/i.test(line)) continue;
    // evita que SADT entre aqui
    if (/\/\s*SADT/i.test(line)) continue;
    const row = parseGuiasLine(line);
    if (row) parsed.push(row);
  }

  // NÃO deduplica por guia: uma mesma guia pode ter vários itens/exames.
  // Se você colar 1 linha ou 10.000 linhas, todas devem entrar na tabela.

  state.guias = parsed;
  // Reaplica status do SADT se já houver
  applySadtToGuias();
  persist();
  render();

  return { count: parsed.length, lines: lines.length };
}

function importSadt(text) {
  const lines = splitRecordsIfSingleLine(text).map(l => l.trim()).filter(Boolean);
  const parsed = [];
  for (const line of lines) {
    if (!line) continue;
    const row = parseSadtLine(line);
    if (row) parsed.push(row);
  }

  state.sadt = parsed; // IMPORTANTE: mostrar TUDO que colar
  applySadtToGuias();
  persist();
  render();

  return { count: parsed.length, lines: lines.length };
}

function applySadtToGuias() {
  const fields = Array.isArray(state.matchFields) && state.matchFields.length ? state.matchFields : ['guia'];

  const bestSadtByKey = new Map();
  for (const r of state.sadt) {
    const k = buildKey(r, fields);
    if (!k) continue;
    const prev = bestSadtByKey.get(k);
    if (!prev || statusRank(r.status) >= statusRank(prev.status)) {
      bestSadtByKey.set(k, r);
    }
  }

  for (const g of state.guias) {
    const k = buildKey(g, fields);
    const s = k ? bestSadtByKey.get(k) : null;
    if (s) {
      g.status = s.status || '';
      if (!g.situacao && s.situacao) g.situacao = s.situacao;
    } else {
      g.status = '';
    }
  }
}

// ---------- Calculations

function getPaidKeySet() {
  const fields = Array.isArray(state.matchFields) && state.matchFields.length ? state.matchFields : ['guia'];
  const set = new Set();
  for (const r of state.sadt) {
    if (norm(r.status) !== 'pago') continue;
    const k = buildKey(r, fields);
    if (k) set.add(k);
  }
  return set;
}

function calcTotals() {
  const total = state.guias.reduce((acc, g) => acc + (Number(g.valor) || 0), 0);
  const paidKeySet = getPaidKeySet();
  const fields = Array.isArray(state.matchFields) && state.matchFields.length ? state.matchFields : ['guia'];
  const pago = state.guias.reduce((acc, g) => {
    const k = buildKey(g, fields);
    return acc + (k && paidKeySet.has(k) ? (Number(g.valor) || 0) : 0);
  }, 0);
  const falta = total - pago;
  return { total, pago, falta };
}

function calcRemessas() {
  const paidKeySet = getPaidKeySet();
  const fields = Array.isArray(state.matchFields) && state.matchFields.length ? state.matchFields : ['guia'];

  const map = new Map();
  for (const g of state.guias) {
    const key = g.remessa || '(sem remessa)';
    const cur = map.get(key) || { remessa: key, total: 0, pago: 0, qtd: 0 };
    const v = Number(g.valor) || 0;
    cur.total += v;
    const k = buildKey(g, fields);
    if (k && paidKeySet.has(k)) cur.pago += v;
    cur.qtd += 1;
    map.set(key, cur);
  }

  const out = [...map.values()].map(r => ({ ...r, falta: r.total - r.pago }));
  // ordena: numérica quando possível
  out.sort((a, b) => {
    const na = Number(a.remessa);
    const nb = Number(b.remessa);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
    return String(a.remessa).localeCompare(String(b.remessa));
  });
  return out;
}

function countBy(list, getter) {
  const map = new Map();
  for (const item of list) {
    const k = getter(item);
    const key = String(k || '').trim() || '(vazio)';
    map.set(key, (map.get(key) || 0) + 1);
  }
  return [...map.entries()].sort((a,b) => b[1] - a[1]);
}

function cleanSituacaoLabel(str) {
  const s = String(str || '').trim();
  if (!s) return '(vazio)';
  return s
    .replace(/Remessa:\s*Lote:\s*Documento:\s*\d+\s*/gi, '')
    .replace(/Documento:\s*\d+\s*/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function calcCounts() {
  // Status SADT (sempre baseado no que foi colado)
  const status = countBy(state.sadt, r => r.status || '(sem status)');

  // Situação: combina GUIAS + SADT (para aparecer mesmo quando não há remessa)
  const situacoes = [];
  for (const g of state.guias) situacoes.push(cleanSituacaoLabel(g.situacao || '(vazio)'));
  for (const s of state.sadt) situacoes.push(cleanSituacaoLabel(s.situacao || '(vazio)'));
  const situacao = countBy(situacoes, x => x);

  return { status, situacao };
}

// ---------- Render

function render() {
  renderKpis();
  renderCounts();
  renderRemessas();
  renderGuias();
  renderSadt();
}

function renderKpis() {
  const { total, pago, falta } = calcTotals();
  els.kpiTotal.textContent = fmtBRL(total);
  els.kpiPago.textContent = fmtBRL(pago);
  els.kpiFalta.textContent = fmtBRL(falta);
}

function renderCounts() {
  const { status, situacao } = calcCounts();

  els.statusCounts.innerHTML = '';
  for (const [k, v] of status) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.textContent = `${k}: ${v}`;
    els.statusCounts.appendChild(chip);
  }

  els.situacaoCounts.innerHTML = '';
  for (const [k, v] of situacao) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.textContent = `${k}: ${v}`;
    els.situacaoCounts.appendChild(chip);
  }
}

function renderRemessas() {
  const remessas = calcRemessas();
  const rows = remessas.map(r => {
    return `
      <tr>
        <td>${escapeHtml(r.remessa)}</td>
        <td class="num">${fmtBRL(r.total)}</td>
        <td class="num">${fmtBRL(r.pago)}</td>
        <td class="num">${fmtBRL(r.falta)}</td>
        <td class="num">${r.qtd}</td>
      </tr>
    `;
  }).join('');
  els.tblRemessasBody.innerHTML = rows || '<tr><td colspan="5" class="muted">Sem remessas calculadas.</td></tr>';
}

function renderGuias() {
  const q = norm(els.search.value);
  const list = state.guias.filter(g => {
    if (!q) return true;
    const blob = norm([g.guia, g.remessa, g.nome, g.exame, g.fonte, g.situacao, g.status].join(' | '));
    return blob.includes(q);
  });

  els.countGuias.textContent = `${list.length} / ${state.guias.length}`;
  const rows = list.map(g => {
    const statusText = g.status || '(sem status)';
    const emoji = emojiForStatus(g.status || '');
    return `
      <tr>
        <td>${escapeHtml(g.guia)}</td>
        <td>${escapeHtml(g.remessa || '')}</td>
        <td>${escapeHtml(g.nome || '')}</td>
        <td>${escapeHtml(g.exame || '')}</td>
        <td class="num">${fmtBRL(Number(g.valor) || 0)}</td>
        <td>${escapeHtml(g.fonte || '')}</td>
        <td>${escapeHtml(g.situacao || '')}</td>
        <td><span class="badge">${emoji} ${escapeHtml(statusText)}</span></td>
      </tr>
    `;
  }).join('');
  els.tblGuiasBody.innerHTML = rows || '<tr><td colspan="8" class="muted">Nenhuma linha para exibir.</td></tr>';
}

function renderSadt() {
  els.countSadt.textContent = `${state.sadt.length} linhas (SADT)`;

  const rows = state.sadt.map(r => {
    const statusText = r.status || '(sem status)';
    const emoji = emojiForStatus(r.status || '');
    return `
      <tr>
        <td>${escapeHtml(r.guia)}</td>
        <td>${escapeHtml(r.nome || '')}</td>
        <td>${escapeHtml(r.situacao || '')}</td>
        <td><span class="badge">${emoji} ${escapeHtml(statusText)}</span></td>
        <td>${escapeHtml(r.remessa || '')}</td>
        <td>${escapeHtml(r.lote || '')}</td>
      </tr>
    `;
  }).join('');
  els.tblSadtBody.innerHTML = rows || '<tr><td colspan="6" class="muted">Nenhuma linha SADT para exibir.</td></tr>';
}

// ---------- Persistence

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ guias: state.guias, sadt: state.sadt, matchFields: state.matchFields }));
  } catch {
    // ignore
  }
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.guias)) state.guias = parsed.guias;
    if (parsed && Array.isArray(parsed.sadt)) state.sadt = parsed.sadt;
    if (parsed && Array.isArray(parsed.matchFields) && parsed.matchFields.length) {
      const cleaned = parsed.matchFields.filter(x => Object.keys(FIELD_LABEL).includes(x));
      state.matchFields = cleaned.length ? cleaned : ['guia'];
    }
    applySadtToGuias();
    updateMatchUI();
  } catch {
    // ignore
  }
}

// ---------- Match (cruzamento) UI

function closeMatchMenu() {
  if (!els.matchMenu) return;
  els.matchMenu.hidden = true;
  els.matchBtn?.setAttribute('aria-expanded', 'false');
}

function openMatchMenu() {
  if (!els.matchMenu) return;
  els.matchMenu.hidden = false;
  els.matchBtn?.setAttribute('aria-expanded', 'true');
}

function updateMatchUI() {
  if (!els.matchBtn || !els.matchMenu) return;
  const label = matchLabel(state.matchFields);
  els.matchBtn.textContent = label || 'Nº Guia';
  const checks = [...els.matchMenu.querySelectorAll('input[type="checkbox"]')];
  for (const c of checks) c.checked = state.matchFields.includes(c.value);
}

function setupMatchUI() {
  if (!els.matchBtn || !els.matchMenu) return;
  updateMatchUI();

  els.matchBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (els.matchMenu.hidden) openMatchMenu();
    else closeMatchMenu();
  });

  els.matchMenu.addEventListener('click', (e) => e.stopPropagation());

  document.addEventListener('click', () => closeMatchMenu());
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMatchMenu(); });

  const checks = [...els.matchMenu.querySelectorAll('input[type="checkbox"]')];
  for (const c of checks) {
    c.addEventListener('change', () => {
      const selected = checks.filter(x => x.checked).map(x => x.value);
      if (!selected.length) {
        // não permite ficar vazio
        c.checked = true;
        showToast('Escolha pelo menos 1 critério de cruzamento.');
        return;
      }

      state.matchFields = selected;
      applySadtToGuias();
      persist();
      render();
      updateMatchUI();
      showToast(`Cruzamento: ${matchLabel(state.matchFields)}`);
    });
  }
}

// ---------- Modal

function openModal(mode) {
  state.mode = mode;
  els.modal.setAttribute('aria-hidden', 'false');
  els.modalTitle.textContent = mode === 'guias' ? 'Importar GUIAS (detalhado)' : 'Importar SADT (status)';
  els.modalHint.textContent = mode === 'guias'
    ? 'Cole linhas tabuladas (TAB/Excel) ou texto do portal contendo Nº Guia e Valor. Importa 1 ou milhares.'
    : 'Cole o relatório do SADT. IMPORTANTE: tudo que colar aparece na tabela SADT, mesmo sem remessa. O cruzamento usa os critérios selecionados.';
  els.modalDiag.textContent = '';
  els.pasteArea.value = '';
  els.pasteArea.focus();
}

function closeModal() {
  els.modal.setAttribute('aria-hidden', 'true');
}

function runImport() {
  const text = els.pasteArea.value;
  const linesDetected = splitRecordsIfSingleLine(text).length;
  const diag = [];
  diag.push(`Linhas detectadas: ${linesDetected}`);

  try {
    if (state.mode === 'guias') {
      const res = importGuias(text);
      diag.push(`Importados (GUIAS): ${res.count}`);
      showToast(`GUIAS importadas: ${res.count} (linhas lidas: ${res.lines})`);
    } else {
      const res = importSadt(text);
      diag.push(`Importados (SADT): ${res.count}`);
      showToast(`SADT importado: ${res.count} (linhas lidas: ${res.lines})`);
    }
  } catch (err) {
    console.error(err);
    diag.push(`ERRO: ${String(err?.message || err)}`);
    showToast('Erro na importação. Veja o diagnóstico no modal.');
  }

  els.modalDiag.textContent = diag.join('\n');
}

// ---------- JSON export/import

function downloadBlobAsJson(filename, payload) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function downloadJSONAll() {
  const payload = {
    exportedAt: new Date().toISOString(),
    version: 1,
    matchFields: state.matchFields,
    guias: state.guias,
    sadt: state.sadt,
  };
  downloadBlobAsJson('guias-remessas.json', payload);
}

function downloadJSONGuias() {
  const payload = {
    exportedAt: new Date().toISOString(),
    version: 1,
    scope: 'guias',
    matchFields: state.matchFields,
    guias: state.guias,
  };
  downloadBlobAsJson('guias.json', payload);
}

function downloadJSONSadt() {
  const payload = {
    exportedAt: new Date().toISOString(),
    version: 1,
    scope: 'sadt',
    matchFields: state.matchFields,
    sadt: state.sadt,
  };
  downloadBlobAsJson('sadt.json', payload);
}

async function handleImportFile(file) {
  const text = await file.text();
  const parsed = JSON.parse(text);

  // aceita JSON completo ou parcial (guias-only / sadt-only)
  if (parsed && Array.isArray(parsed.guias)) state.guias = parsed.guias;
  if (parsed && Array.isArray(parsed.sadt)) state.sadt = parsed.sadt;
  if (parsed && Array.isArray(parsed.matchFields) && parsed.matchFields.length) {
    const cleaned = parsed.matchFields.filter(x => Object.keys(FIELD_LABEL).includes(x));
    state.matchFields = cleaned.length ? cleaned : ['guia'];
    updateMatchUI();
  }
  applySadtToGuias();
  persist();
  render();
  showToast('JSON importado com sucesso.');
}

function clearAll() {
  state.guias = [];
  state.sadt = [];
  persist();
  render();
  showToast('Zerado.');
}

function clearGuiasOnly() {
  if (state.guias.length === 0) {
    showToast('GUIAS já está vazia.');
    return;
  }
  const ok = confirm(`Apagar ${state.guias.length} linha(s) da tabela GUIAS?`);
  if (!ok) return;
  state.guias = [];
  // mantém SADT (para você não perder o status colado)
  persist();
  render();
  showToast('GUIAS apagadas.');
}

function clearSadtOnly() {
  if (state.sadt.length === 0) {
    showToast('SADT já está vazio.');
    return;
  }
  const ok = confirm(`Apagar ${state.sadt.length} linha(s) da tabela SADT? (os status cruzados vão limpar na GUIAS)`);
  if (!ok) return;
  state.sadt = [];
  applySadtToGuias();
  persist();
  render();
  showToast('SADT apagado.');
}

// ---------- Events

els.btnOpenGuias.addEventListener('click', () => openModal('guias'));
els.btnOpenSadt.addEventListener('click', () => openModal('sadt'));
els.btnCloseModal.addEventListener('click', closeModal);

els.modal.addEventListener('click', (e) => {
  if (e.target === els.modal) closeModal();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
});

els.btnClearPaste.addEventListener('click', () => {
  els.pasteArea.value = '';
  els.modalDiag.textContent = '';
  els.pasteArea.focus();
});

els.btnImport.addEventListener('click', runImport);

let __searchTimer = null;
els.search.addEventListener('input', () => {
  if (__searchTimer) clearTimeout(__searchTimer);
  __searchTimer = setTimeout(() => renderGuias(), 180);
});

els.btnExportAll?.addEventListener('click', downloadJSONAll);
els.btnExportGuias?.addEventListener('click', downloadJSONGuias);
els.btnExportSadt?.addEventListener('click', downloadJSONSadt);

els.btnImportJson?.addEventListener('click', () => {
  els.fileImport?.click();
});

els.fileImport?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    await handleImportFile(file);
  } catch (err) {
    console.error(err);
    showToast('Falha ao importar JSON.');
  } finally {
    e.target.value = '';
  }
});

// Drag & drop JSON
function showDropZone(show) {
  if (!els.dropZone) return;
  els.dropZone.hidden = !show;
}

window.addEventListener('dragover', (e) => {
  e.preventDefault();
  showDropZone(true);
});

window.addEventListener('dragleave', (e) => {
  // só esconde quando sai da janela
  if (e.relatedTarget === null) showDropZone(false);
});

window.addEventListener('drop', async (e) => {
  e.preventDefault();
  showDropZone(false);

  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  if (!/\.json$/i.test(file.name)) {
    showToast('Solte um arquivo .json.');
    return;
  }

  try {
    await handleImportFile(file);
  } catch (err) {
    console.error(err);
    showToast('Falha ao importar JSON.');
  }
});

els.btnClear.addEventListener('click', clearAll);

els.btnClearGuias?.addEventListener('click', clearGuiasOnly);
els.btnClearSadt?.addEventListener('click', clearSadtOnly);

// ---------- Init

setupMatchUI();
load();
render();
showToast('Pronto. Importar GUIAS e/ou SADT para cruzar status.');
