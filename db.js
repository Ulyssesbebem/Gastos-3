const DB = {
  CARTOES: ['Nubank', 'C6 Bank', 'Itaú', 'Porto', 'Bradesco', 'Santander', 'Inter', 'XP'],
  CORES: ['#16a085','#c0392b','#8e44ad','#2980b9','#d35400','#27ae60','#e67e22','#1abc9c','#9b59b6','#34495e'],
  EMOJIS: ['👤','👨','👩','👦','👧','👴','👵','🧑','👫','🧒'],

  // ── Config ──────────────────────────────────────────────
  getConfig() { return JSON.parse(localStorage.getItem('g3_config') || 'null'); },
  saveConfig(c) { localStorage.setItem('g3_config', JSON.stringify(c)); },
  isConfigured() { const c = this.getConfig(); return !!(c && c.configurado); },

  // ── Pessoas ──────────────────────────────────────────────
  getPessoas() { return JSON.parse(localStorage.getItem('g3_pessoas') || '[]'); },
  savePessoas(p) { localStorage.setItem('g3_pessoas', JSON.stringify(p)); },
  addPessoa(obj) {
    const all = this.getPessoas();
    const chave = this.gerarChave(obj.nome) + '_' + Date.now();
    const nova = { ...obj, id: Date.now(), chave };
    all.push(nova);
    this.savePessoas(all);
    return nova;
  },
  updatePessoa(id, upd) {
    const all = this.getPessoas();
    const i = all.findIndex(p => p.id === id);
    if (i !== -1) { Object.assign(all[i], upd); this.savePessoas(all); }
  },
  deletePessoa(id) { this.savePessoas(this.getPessoas().filter(p => p.id !== id)); },

  // ── Categorias extras ─────────────────────────────────────
  getCategoriasExtras() { return JSON.parse(localStorage.getItem('g3_cats') || '[]'); },
  saveCategorias(c) { localStorage.setItem('g3_cats', JSON.stringify(c)); },
  addCategoria(obj) {
    const all = this.getCategoriasExtras();
    const nova = { ...obj, id: Date.now(), chave: this.gerarChave(obj.nome) + '_' + Date.now() };
    all.push(nova);
    this.saveCategorias(all);
    return nova;
  },
  deleteCategoria(id) { this.saveCategorias(this.getCategoriasExtras().filter(c => c.id !== id)); },

  // ── Monta lista completa de categorias ────────────────────
  getCategorias() {
    const cfg = this.getConfig();
    if (!cfg) return [];
    const cats = [];
    if (cfg.modoCasa) cats.push({ chave:'casa', nome:'Contas de Casa', emoji:'🏠', cor:'#e67e22', tipo:'casa' });
    this.getPessoas().forEach(p => cats.push({ chave: p.chave, nome: p.nome, emoji: p.emoji, cor: p.cor, tipo:'pessoa', pessoaId: p.id }));
    cats.push({ chave:'pessoal', nome: cfg.nomePrincipal || 'Meus Gastos', emoji: cfg.emojiPrincipal || '👤', cor:'#2980b9', tipo:'pessoal' });
    this.getCategoriasExtras().forEach(c => cats.push({ ...c, tipo:'extra' }));
    return cats;
  },

  // ── Despesas ─────────────────────────────────────────────
  getDespesas() { return JSON.parse(localStorage.getItem('g3_despesas') || '[]'); },
  getReceitas() { return JSON.parse(localStorage.getItem('g3_receitas') || '[]'); },
  saveDespesas(d) { localStorage.setItem('g3_despesas', JSON.stringify(d)); },
  saveReceitas(r) { localStorage.setItem('g3_receitas', JSON.stringify(r)); },

  addDespesa(obj) {
    const all = this.getDespesas();
    const match = (obj.parcela || '').match(/^(\d+)\s*\/\s*(\d+)$/);
    if (match) {
      const ini = parseInt(match[1]), tot = parseInt(match[2]);
      let mes = obj.mes;
      for (let i = ini; i <= tot; i++) {
        all.push({ ...obj, id: Date.now() + i, parcela: `${i}/${tot}`, mes, criado_em: new Date().toISOString() });
        mes = this.mesProximo(mes);
      }
    } else {
      all.push({ ...obj, id: Date.now(), criado_em: new Date().toISOString() });
    }
    this.saveDespesas(all);
  },
  updateDespesa(id, upd) {
    const all = this.getDespesas();
    const idx = all.findIndex(d => d.id === id);
    if (idx === -1) return;
    const orig = all[idx];
    if (orig.chaveCompra && upd.categoria && upd.categoria !== orig.categoria) {
      all.forEach(d => { if (d.chaveCompra === orig.chaveCompra && d.id !== orig.id) d.categoria = upd.categoria; });
      const compras = this.getCompras(); compras[orig.chaveCompra] = { categoria: upd.categoria }; this.saveCompras(compras);
      this.aprenderRegra(orig.descricao, upd.categoria);
    }
    const match = (orig.parcela || '').match(/^(\d+)\/(\d+)$/);
    if (match) {
      const num = parseInt(match[1]), tot = parseInt(match[2]);
      for (let i = num + 1; i <= tot; i++) {
        const irma = all.find(d => d.descricao === orig.descricao && d.categoria === orig.categoria && d.parcela === `${i}/${tot}`);
        if (irma) Object.assign(irma, { categoria: upd.categoria, descricao: upd.descricao, valor: upd.valor, cartao: upd.cartao });
      }
    }
    // Mudou o mês de uma parcela: as parcelas seguintes da mesma compra andam junto.
    if (upd.mes && upd.mes !== orig.mes && orig.chaveCompra && match) {
      const delta = (m) => { const [a, b] = m.split('-').map(Number); return a * 12 + b; };
      const k = delta(upd.mes) - delta(orig.mes);
      const num = parseInt(match[1]);
      all.forEach(d => {
        const pm = (d.parcela || '').match(/^(\d+)\//);
        if (d.id !== orig.id && d.chaveCompra === orig.chaveCompra && pm && parseInt(pm[1]) > num) {
          let m = d.mes; for (let i = 0; i < Math.abs(k); i++) m = k > 0 ? this.mesProximo(m) : this.mesAnterior(m);
          d.mes = m;
        }
      });
    }
    Object.assign(all[idx], upd);
    this.saveDespesas(all);
  },
  deleteDespesa(id) {
    const d = this.getDespesas().find(x => x.id === id);
    if (d && d.origemId) this.marcarVisto(d.origemId, 'excluido'); // excluída de propósito: não volta da importação
    this.saveDespesas(this.getDespesas().filter(x => x.id !== id));
  },

  addReceita(obj) {
    const all = this.getReceitas();
    all.push({ ...obj, id: Date.now(), criado_em: new Date().toISOString() });
    this.saveReceitas(all);
  },
  updateReceita(id, upd) {
    const all = this.getReceitas();
    const i = all.findIndex(r => r.id === id);
    if (i !== -1) { Object.assign(all[i], upd); this.saveReceitas(all); }
  },
  deleteReceita(id) { this.saveReceitas(this.getReceitas().filter(r => r.id !== id)); },

  // ── Cálculos ──────────────────────────────────────────────
  calcularMes(mes) {
    const cfg = this.getConfig();
    const despesas = this.getDespesas().filter(d => d.mes === mes);
    const receitas = this.getReceitas().filter(r => r.mes === mes);
    const pessoas = this.getPessoas();
    const cats = this.getCategorias();

    const totais = {};
    cats.forEach(c => {
      totais[c.chave] = despesas.filter(d => d.categoria === c.chave).reduce((s, d) => s + d.valor, 0);
    });

    const totalCasa = totais['casa'] || 0;
    const pessoasQueDividemCasa = pessoas.filter(p => p.divideCasa);
    const numDivisoesCasa = pessoasQueDividemCasa.length + 1;
    const casaPorPessoa = cfg.modoCasa ? totalCasa / numDivisoesCasa : 0;

    const devedores = {};
    pessoas.forEach(p => {
      let total = 0;
      if (p.usaCartao) total += totais[p.chave] || 0;
      if (p.divideCasa) total += casaPorPessoa;
      devedores[p.chave] = total;
    });

    const totalDevedores = Object.values(devedores).reduce((s, v) => s + v, 0);
    const totalReceitaManual = receitas.reduce((s, r) => s + r.valor, 0);
    const totalReceitas = totalReceitaManual + totalDevedores;
    const totalDespesas = Object.values(totais).reduce((s, v) => s + v, 0);
    const meusGastosReais = (totais['pessoal'] || 0) + casaPorPessoa;
    const saldo = totalReceitas - totalDespesas;

    return { totais, totalCasa, casaPorPessoa, numDivisoesCasa, devedores, totalDevedores, totalReceitaManual, totalReceitas, totalDespesas, meusGastosReais, saldo };
  },

  // ── Tempo ─────────────────────────────────────────────────
  getMesAtual() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
  },
  mesAnterior(mes) {
    const [a, m] = mes.split('-').map(Number);
    return m === 1 ? `${a-1}-12` : `${a}-${String(m-1).padStart(2,'0')}`;
  },
  mesProximo(mes) {
    const [a, m] = mes.split('-').map(Number);
    return m === 12 ? `${a+1}-01` : `${a}-${String(m+1).padStart(2,'0')}`;
  },
  getMesesDisponiveis(mesAtual) {
    const s = new Set();
    this.getDespesas().forEach(d => s.add(d.mes));
    this.getReceitas().forEach(r => s.add(r.mes));
    const atual = mesAtual || this.getMesAtual();
    s.add(atual); s.add(this.mesAnterior(atual)); s.add(this.mesProximo(atual));
    return [...s].sort().reverse();
  },
  formatarMes(mes) {
    const n = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
    const [a, m] = mes.split('-').map(Number);
    return `${n[m-1]} ${a}`;
  },


  // ── Importação automática (Open Finance via Worker) ──────
  getImport() { return JSON.parse(localStorage.getItem('g3_import') || '{}'); },
  saveImport(c) { localStorage.setItem('g3_import', JSON.stringify(c)); },
  importAtivo() { const c = this.getImport(); return !!(c.url && c.token); },
  getPendentes() { return JSON.parse(localStorage.getItem('g3_pendentes') || '[]'); },
  savePendentes(p) { localStorage.setItem('g3_pendentes', JSON.stringify(p)); },
  getVistos() { return JSON.parse(localStorage.getItem('g3_vistos') || '{}'); },
  marcarVisto(id, status) { const v = this.getVistos(); v[id] = status; localStorage.setItem('g3_vistos', JSON.stringify(v)); },
  getRegras() { return JSON.parse(localStorage.getItem('g3_regras') || '{}'); },
  chaveLoja(desc) {
    // "IFOOD *RESTAURANTE X" -> "ifood"; "POSTO SHELL 123" -> "posto shell"
    return String(desc || '').split('*')[0].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\d+\/\d+/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 2).join(' ');
  },
  sugerirCategoria(desc) { return this.getRegras()[this.chaveLoja(desc)] || null; },
  aprenderRegra(desc, categoria) { const r = this.getRegras(); r[this.chaveLoja(desc)] = categoria; localStorage.setItem('g3_regras', JSON.stringify(r)); },

  // Busca compras novas no Worker e junta na fila de pendentes. Devolve a fila.
  // Baixa as compras do Worker (desde 60 dias antes do início mais antigo das faturas).
  async baixarTransacoes() {
    const cfg = this.getImport();
    // Busca sempre desde o início da fatura aberta (o mais antigo entre os cartões).
    const cortes = Object.values(cfg.corte || {}).sort();
    // (olha 60 dias antes, para pegar o que o banco ainda marca como fatura atual com data anterior)
    const desde = cortes.length
      ? new Date(new Date(cortes[0] + 'T12:00').getTime() - 60 * 864e5).toISOString().slice(0, 10)
      : new Date(Date.now() - 70 * 864e5).toISOString().slice(0, 10);
    let r;
    try {
      r = await fetch(`${cfg.url.replace(/\/+$/, '')}/transacoes?desde=${desde}`, {
        headers: { Authorization: `Bearer ${cfg.token}` }, cache: 'no-store',
      });
    } catch (e) { throw new Error('Sem internet ou o Worker não respondeu'); }
    if (r.status === 401) throw new Error('Senha do Worker incorreta');
    if (!r.ok) throw new Error('Não consegui buscar os gastos agora');
    return r.json();
  },

  async buscarPendentes() {
    const cfg = this.getImport();
    if (!cfg.url || !cfg.token) return this.getPendentes();
    const dados = await this.baixarTransacoes();
    // "Já lançada" só vale se o gasto ainda existe (ex.: depois de apagar tudo, as compras voltam).
    const vistos = this.getVistos();
    const lancadas = new Set(this.getDespesas().map(d => d.origemId).filter(Boolean));
    Object.keys(vistos).forEach(id => { if (vistos[id] === 'lancado' && !lancadas.has(id)) delete vistos[id]; });
    localStorage.setItem('g3_vistos', JSON.stringify(vistos));
    const fila = this.getPendentes();
    // Para cada cartão que aparece pela primeira vez, descobre onde começa a fatura aberta:
    // o dia seguinte à última compra de fatura já fechada (informação do Open Finance).
    // Se o banco não informar, usa os últimos 30 dias.
    cfg.corte = cfg.corte || {}; cfg.corteOrigem = cfg.corteOrigem || {};
    const ult = {};       // última compra de fatura já fechada
    const iniAtual = {};  // compra mais antiga da fatura atual (status PENDING / fatura aberta)
    const comCorteNovo = new Set();
    const hojeStr = this.hoje();
    (dados.transacoes || []).forEach(t => {
      if (cfg.corte[t.cartao]) return;
      comCorteNovo.add(t.cartao);
      const d = t.lancamento || t.data;
      if (t.fechada === true && (!ult[t.cartao] || d > ult[t.cartao])) ult[t.cartao] = d;
      if (t.fechada === false && d <= hojeStr && (!iniAtual[t.cartao] || d < iniAtual[t.cartao])) iniAtual[t.cartao] = d;
    });
    comCorteNovo.forEach(c => {
      if (iniAtual[c] && (!ult[c] || iniAtual[c] > ult[c])) {
        cfg.corte[c] = iniAtual[c]; cfg.corteOrigem[c] = 'fatura atual';
      } else if (ult[c]) {
        const x = new Date(ult[c] + 'T12:00'); x.setDate(x.getDate() + 1);
        cfg.corte[c] = x.toISOString().slice(0, 10); cfg.corteOrigem[c] = 'fatura';
      } else {
        cfg.corte[c] = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10); cfg.corteOrigem[c] = 'estimado';
      }
    });
    // Antes do início da fatura = fatura já paga. Exceção: o banco marca como fatura atual (pendente).
    const antesDoCorte = t => t.fechada !== false && (cfg.corte[t.cartao] && (t.lancamento || t.data) < cfg.corte[t.cartao]);
    // Parcelas de uma compra já classificada entram sozinhas, na mesma categoria.
    const novos = new Map((dados.transacoes || []).map(t => [t.id, t]));
    // Gasto já lançado com nome genérico do banco ("Compra a Vista sem Juros MasterCard"): troca pelo nome da loja, se veio.
    const GENERICO = /compra (a|à) vista|compra parcelad|sem juros|com juros|^compra$/i;
    const desp = this.getDespesas(); let mudou = false;
    desp.forEach(d => {
      const n = d.origemId && novos.get(d.origemId);
      if (n && GENERICO.test(d.descricao || '') && n.descricao && !GENERICO.test(n.descricao)) { d.descricao = n.descricao; mudou = true; }
    });
    if (mudou) this.saveDespesas(desp);
    const ids = new Set(fila.map(t => t.id));
    const filaAtual = fila.map(t => novos.has(t.id) ? { ...t, ...novos.get(t.id) } : t); // atualiza nome/valor do que já estava na fila
    (dados.transacoes || []).forEach(t => {
      if (vistos[t.id] || ids.has(t.id) || antesDoCorte(t)) return;
      if (this.parcelaJaTratada(t)) return;
      filaAtual.push(t);
    });
    fila.length = 0; fila.push(...filaAtual);
    fila.sort((a, b) => a.data.localeCompare(b.data) || String(a.lancamento || '').localeCompare(String(b.lancamento || '')));
    this.savePendentes(fila);
    cfg.erros = dados.erros || [];
    if (dados.atualizacoes) cfg.atualizacoes = dados.atualizacoes;
    // Só avança a data da busca quando todos os cartões foram lidos; senão, a próxima busca olha de novo desde o começo.
    if (!cfg.erros.length) cfg.ultimaBusca = new Date().toISOString();
    this.saveImport(cfg);
    return fila;
  },

  // Lança uma compra importada como despesa, sem gerar parcelas futuras
  // (o banco manda cada parcela no mês em que ela cai).
  // Mês da fatura em que uma data cai, pelo dia de início da fatura do cartão.
  // Ex.: Nubank começa dia 25 → lançamento em 26/11 é da fatura de dezembro; Itaú começa dia 1 → 05/12 é dezembro.
  mesFatura(cartao, dataISO) {
    const corte = (this.getImport().corte || {})[cartao];
    if (!corte || !dataISO) return null;
    const ini = parseInt(corte.slice(8, 10));
    const [a, m, d] = dataISO.slice(0, 10).split('-').map(Number);
    let mes = `${a}-${String(m).padStart(2, '0')}`;
    if (d >= ini) { if (ini > 15) mes = this.mesProximo(mes); }
    else { if (ini <= 15) mes = this.mesAnterior(mes); }
    return mes;
  },
  // Último dia da fatura aberta: véspera do mesmo dia no mês seguinte ao início.
  // Ex.: Itaú começa 28/11 → vai até 27/12. Parcela datada de 22/12 ainda é desta fatura.
  fimFatura(cartao) {
    const corte = (this.getImport().corte || {})[cartao];
    if (!corte) return null;
    const [a, m, d] = corte.split('-').map(Number);
    const f = new Date(a, m, d - 1); // m já é o mês seguinte (Date usa mês 0–11)
    return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
  },

  // Mês sugerido = mês da fatura (fatura que vence em janeiro → dezembro). Sem data de início da fatura, usa o mês da data.
  mesSugerido(t) {
    const d = t.lancamento || t.data;
    // Lançamento atrasado: data antes do início, mas o banco diz que está na fatura atual → mês da fatura atual.
    const corte = (this.getImport().corte || {})[t.cartao];
    if (t.fechada === false && corte && d < corte) return this.mesFatura(t.cartao, corte);
    return this.mesFatura(t.cartao, d) || d.slice(0, 7);
  },

  // Identifica a compra original (todas as parcelas têm a mesma chave).
  chaveCompra(t) {
    const desc = String(t.descricao || '').toLowerCase().replace(/\b\d{1,2}\s*\/\s*\d{1,2}\b/g, '').replace(/\s+/g, ' ').trim();
    return [t.cartao, t.data, Number(t.valor).toFixed(2), desc].join('|');
  },
  getCompras() { return JSON.parse(localStorage.getItem('g3_compras') || '{}'); },
  saveCompras(c) { localStorage.setItem('g3_compras', JSON.stringify(c)); },

  // Parcela que chega do banco mas já foi lançada (ou prevista) quando a compra foi classificada.
  parcelaJaTratada(t) {
    const compra = this.getCompras()[this.chaveCompra(t)];
    if (!compra) return false;
    if (!compra.ignorada && !this.getCategorias().some(c => c.chave === compra.categoria)) return false;
    const n = (t.parcela || '').split('/')[0];
    const all = this.getDespesas();
    const jaTem = all.find(d => d.chaveCompra === this.chaveCompra(t) &&
      ((t.parcela && d.parcela === t.parcela) || (!t.parcela && (d.lancamento || d.data) === (t.lancamento || t.data))));
    if (jaTem) {
      // parcela prevista que agora chegou do banco: passa a ser a real (conta no total da fatura)
      if (jaTem.previsto || !jaTem.origemId) {
        Object.assign(jaTem, { previsto: false, origemId: t.id, lancamento: t.lancamento || null });
        this.saveDespesas(all);
      }
      this.marcarVisto(t.id, 'lancado'); return true;
    }
    if (compra.ignorada) { this.marcarVisto(t.id, 'ignorado'); return true; }
    // parcela nova de compra já classificada: lança direto no mês dela
    this.lancarUma(t, compra.categoria, this.mesSugerido(t));
    return true;
  },

  lancarUma(t, categoria, mes, extra = {}) {
    const all = this.getDespesas();
    all.push({
      id: Date.now() + Math.floor(Math.random() * 100000), mes, categoria,
      descricao: t.descricao, valor: t.valor, parcela: t.parcela || null,
      cartao: t.cartao || null, data: t.data || null, lancamento: t.lancamento || null,
      origem: 'openfinance', origemId: t.id || null, chaveCompra: this.chaveCompra(t), faturaAberta: t.fechada === false || undefined,
      criado_em: new Date().toISOString(), ...extra,
    });
    this.saveDespesas(all);
    if (t.id) this.marcarVisto(t.id, 'lancado');
  },

  // Está na fatura atual do cartão? (dentro do período, ou marcada pelo banco como fatura atual)
  naFaturaAtual(t) {
    const corte = (this.getImport().corte || {})[t.cartao];
    const fim = this.fimFatura(t.cartao);
    const d = t.lancamento || t.data;
    return !!(corte && fim && d && d <= fim && (d >= corte || t.fechada === false));
  },

  // Conferência: compras da fatura atual que não viraram gasto no app.
  async conferirFatura() {
    const dados = await this.baixarTransacoes();
    const despesas = this.getDespesas();
    const porId = new Set(despesas.map(d => d.origemId).filter(Boolean));
    const vistos = this.getVistos();
    const naFila = new Set(this.getPendentes().map(t => t.id));
    const res = {};
    (dados.transacoes || []).filter(t => this.naFaturaAtual(t)).forEach(t => {
      const r = res[t.cartao] = res[t.cartao] || { total: 0, n: 0, faltando: [] };
      r.total += t.valor; r.n++;
      if (porId.has(t.id)) return;
      const chave = this.chaveCompra(t);
      if (despesas.some(d => d.chaveCompra === chave && t.parcela && d.parcela === t.parcela)) return; // lançada como parcela
      const motivo = naFila.has(t.id) ? 'na fila' : vistos[t.id] === 'ignorado' ? 'ignorada' : vistos[t.id] === 'excluido' ? 'excluída do app' : 'não lançada';
      r.faltando.push({ ...t, motivo });
    });
    return { cartoes: res, erros: dados.erros || [] };
  },

  // Traz uma compra de volta para a fila (desfaz "ignorar" ou "excluir").
  trazerDeVolta(t) {
    const vistos = this.getVistos(); delete vistos[t.id]; localStorage.setItem('g3_vistos', JSON.stringify(vistos));
    const compras = this.getCompras(); const k = this.chaveCompra(t);
    if (compras[k] && compras[k].ignorada) { delete compras[k]; this.saveCompras(compras); }
    const fila = this.getPendentes();
    if (!fila.some(x => x.id === t.id)) { const { motivo, ...limpo } = t; fila.unshift(limpo); this.savePendentes(fila); }
  },

  // Lança a compra e todas as parcelas dela, cada uma no seu mês.
  lancarImportada(t, categoria, mes) {
    const chave = this.chaveCompra(t);
    const compras = this.getCompras(); compras[chave] = { categoria }; this.saveCompras(compras);
    this.aprenderRegra(t.descricao, categoria);
    const fila = this.getPendentes();
    const irmas = fila.filter(x => x.id !== t.id && this.chaveCompra(x) === chave);
    this.lancarUma(t, categoria, mes);
    // parcelas que o banco já mandou: cada uma no mês em que cai (mantendo a escolha de mês da atual)
    const desloc = (mesBase, de, para) => {
      const [a1, m1] = de.slice(0, 7).split('-').map(Number), [a2, m2] = para.slice(0, 7).split('-').map(Number);
      let m = mesBase; let k = (a2 - a1) * 12 + (m2 - m1);
      while (k > 0) { m = this.mesProximo(m); k--; } while (k < 0) { m = this.mesAnterior(m); k++; }
      return m;
    };
    const base = t.lancamento || t.data;
    irmas.forEach(x => this.lancarUma(x, categoria, desloc(mes, base, x.lancamento || x.data)));
    // parcelas que o banco ainda não mandou: lança previstas
    const p = (t.parcela || '').match(/^(\d+)\/(\d+)$/);
    if (p) {
      const atual = +p[1], total = +p[2];
      const existentes = new Set([t.parcela, ...irmas.map(x => x.parcela)].filter(Boolean));
      let m = mes;
      for (let i = atual + 1; i <= total; i++) {
        m = this.mesProximo(m);
        const parc = `${i}/${total}`;
        if (existentes.has(parc)) continue;
        const descricao = String(t.descricao).replace(/\b\d{1,2}\s*\/\s*\d{1,2}\b/, parc);
        this.lancarUma({ ...t, id: null, descricao, parcela: parc, lancamento: null }, categoria, m, { previsto: true });
      }
    }
    const idsLancados = new Set([t.id, ...irmas.map(x => x.id)]);
    this.savePendentes(this.getPendentes().filter(x => !idsLancados.has(x.id)));
  },
  ignorarImportada(t) {
    const chave = this.chaveCompra(t);
    const compras = this.getCompras(); compras[chave] = { ignorada: true }; this.saveCompras(compras);
    const fila = this.getPendentes();
    fila.filter(x => this.chaveCompra(x) === chave).forEach(x => this.marcarVisto(x.id, 'ignorado'));
    this.savePendentes(fila.filter(x => this.chaveCompra(x) !== chave));
  },

  // ── Utilitários ───────────────────────────────────────────
  gerarChave(nome) {
    return nome.toLowerCase()
      .replace(/[ãáâà]/g,'a').replace(/[éê]/g,'e').replace(/[íî]/g,'i')
      .replace(/[óôõ]/g,'o').replace(/[úû]/g,'u').replace(/ç/g,'c')
      .replace(/[^a-z0-9]/g,'').slice(0, 12);
  },
  fmt(v) { return Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
  fmt0(v) { return Math.round(v).toLocaleString('pt-BR'); },
  escHtml(s) { return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); },
  hoje() { return new Date().toISOString().split('T')[0]; },
};
