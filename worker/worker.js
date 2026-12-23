// Gastos 3 — Worker da Cloudflare que busca as compras dos cartões na Pluggy (MeuPluggy).
// Publicado automaticamente pela Cloudflare (Workers Builds) a cada push que mexe em worker/.
//
// Variáveis (Cloudflare → Worker → Settings → Variables and Secrets), todas do tipo "Secret":
//   PLUGGY_CLIENT_ID      → Client ID do painel da Pluggy
//   PLUGGY_CLIENT_SECRET  → Client Secret do painel da Pluggy
//   APP_TOKEN             → senha longa e aleatória; a mesma vai nas configurações do app
//   ITEMS                 → itens e nomes dos cartões, separados por ;  ex.:
//                           id-do-item-1=Itaú;id-do-item-2=Nubank;id-do-item-3=C6 Bank;id-do-item-4=Porto
//
// Rotas: GET /transacoes?desde=AAAA-MM-DD e GET /diagnostico   (cabeçalho Authorization: Bearer <APP_TOKEN>)
// Devolve só compras de cartão de crédito, com o mínimo de dados.

const API = 'https://api.pluggy.ai';
const ORIGENS = ['https://ulyssesbebem.github.io'];

export default {
  async fetch(req, env) {
    const origem = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ORIGENS.includes(origem) ? origem : ORIGENS[0],
      'Access-Control-Allow-Headers': 'Authorization',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Vary': 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });

    const json = (obj, status = 200) =>
      new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

    const auth = req.headers.get('Authorization') || '';
    if (!env.APP_TOKEN || !iguais(auth, `Bearer ${env.APP_TOKEN}`)) return json({ erro: 'não autorizado' }, 401);

    const url = new URL(req.url);
    if (url.pathname === '/diagnostico') {
      try { return json(await diagnostico(env)); } catch (e) { return json({ erro: String(e.message || e) }, 502); }
    }
    if (url.pathname !== '/transacoes') return json({ erro: 'rota inexistente' }, 404);

    const desde = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('desde') || '')
      ? url.searchParams.get('desde')
      : new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);

    try {
      const apiKey = await autenticar(env);
      const itens = (env.ITEMS || '').split(';').map(s => s.trim()).filter(Boolean).map(s => {
        const i = s.indexOf('=');
        return { id: s.slice(0, i).trim(), cartao: s.slice(i + 1).trim() };
      });

      const saida = [];
      const erros = [];
      const atualizacoes = {};
      for (const item of itens) {
        try {
          // quando o MeuPluggy atualizou esse banco pela última vez
          try { const it = await get(apiKey, `/items/${encodeURIComponent(item.id)}`); atualizacoes[item.cartao] = it.lastUpdatedAt || null; } catch (e) {}
          const contas = await get(apiKey, `/accounts?itemId=${encodeURIComponent(item.id)}&type=CREDIT`);
          for (const conta of contas.results || []) {
            // Faturas já fechadas (Open Finance liga cada compra à sua fatura por billId)
            let fechadas = null;
            try {
              const b = await get(apiKey, `/bills?accountId=${conta.id}&pageSize=100`);
              fechadas = new Set((b.results || []).map(x => x.id));
            } catch (e) { /* sem faturas: decide pelo status */ }
            for (const t of await todasTransacoes(apiKey, conta.id, desde)) {
              if (!ehCompra(t)) continue;
              const cc = t.creditCardMetadata || {};
              saida.push({
                id: t.id,
                ...nomes(t, item.cartao),
                categoriaBanco: t.category || null,
                // Compra internacional: "amount" vem na moeda original (ex.: US$); o valor da fatura em reais fica em amountInAccountCurrency.
                valor: Math.round(Math.abs(valorEmReais(t)) * 100) / 100,
                moeda: t.currencyCode && t.currencyCode !== 'BRL' ? `${t.currencyCode} ${Math.abs(t.amount).toFixed(2)}` : null,
                data: String(cc.purchaseDate || t.date).slice(0, 10),
                lancamento: String(t.date).slice(0, 10),
                parcela: cc.totalInstallments > 1 ? `${cc.installmentNumber}/${cc.totalInstallments}` : null,
                cartao: item.cartao,
                fechada: faturaFechada(t, cc, fechadas),
              });
            }
          }
        } catch (e) {
          erros.push({ cartao: item.cartao, motivo: String(e.message || e).slice(0, 200) });
        }
      }
      saida.sort((a, b) => a.data.localeCompare(b.data));
      return json({ transacoes: saida, erros, atualizacoes });
    } catch (e) {
      return json({ erro: 'falha ao falar com a Pluggy' }, 502);
    }
  },
};

// Compra = débito no cartão. Ficam de fora pagamentos de fatura, estornos e créditos.
function ehCompra(t) {
  if (t.type !== 'DEBIT') return false;
  if (t.status && t.status !== 'POSTED' && t.status !== 'PENDING') return false;
  const d = `${t.description || ''} ${t.descriptionRaw || ''}`.toLowerCase();
  // Só tira pagamento da própria fatura e estornos. "Instituição de Pagamento" (ex.: RecargaPay) é compra e fica.
  if (/pagamento (de |da )?fatura|pagamento recebido|pagamento efetuado|pgto fatura|pag fatura|pagto fatura|bill payment|estorno|anuidade estornada/.test(d)) return false;
  return true;
}

// Escolhe o nome mais específico da compra. Alguns bancos (ex.: C6) mandam em "description" um texto genérico
// como "Compra a Vista sem Juros MasterCard"; o nome da loja vem em descriptionRaw ou no merchant.
const GENERICO = /compra (a|à) vista|compra parcelad|sem juros|com juros|mastercard|visa|elo |compra (no )?cr[eé]dito|compra nacional|compra internacional|^compra$|pagamento|lan[cç]amento/i;
function nomes(t, cartao) {
  const banco = String(cartao || '').toLowerCase().split(' ')[0];
  const cands = [t.description, t.descriptionRaw, t.merchant && t.merchant.name, t.merchant && t.merchant.businessName]
    .map(x => String(x || '').trim()).filter(Boolean);
  const bom = x => !GENERICO.test(x) && !(banco && x.toLowerCase() === banco);
  const principal = cands.find(bom) || cands[0] || 'Compra';
  const outro = cands.find(x => x.toLowerCase() !== principal.toLowerCase() && !(banco && x.toLowerCase() === banco)) || null;
  return { descricao: principal, loja: outro };
}

function valorEmReais(t) {
  if (t.currencyCode && t.currencyCode !== 'BRL' && t.amountInAccountCurrency != null) return t.amountInAccountCurrency;
  return t.amount;
}

// true = compra de fatura já fechada; false = fatura aberta; null = o banco não informou.
function faturaFechada(t, cc, fechadas) {
  if (t.status === 'PENDING') return false; // fatura atual
  if (cc.billId && fechadas && fechadas.has(cc.billId)) return true;
  if (fechadas && fechadas.size && !cc.billId) return false;
  return null;
}

// Mostra como cada banco informa as faturas, sem valores nem nomes de lojas.
async function diagnostico(env) {
  const apiKey = await autenticar(env);
  const desde = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
  const saida = [];
  for (const s of (env.ITEMS || '').split(';').map(x => x.trim()).filter(Boolean)) {
    const i = s.indexOf('='); const id = s.slice(0, i).trim(); const cartao = s.slice(i + 1).trim();
    const r = { cartao, contas: [] };
    try {
      const contas = await get(apiKey, `/accounts?itemId=${encodeURIComponent(id)}&type=CREDIT`);
      for (const conta of contas.results || []) {
        const c = { exemplos: [], tipo: conta.subtype, fechamento: (conta.creditData || {}).balanceCloseDate || null, vencimento: (conta.creditData || {}).balanceDueDate || null, faturas: [], grupos: {}, status: {} };
        try {
          const b = await get(apiKey, `/bills?accountId=${conta.id}&pageSize=100`);
          c.faturas = (b.results || []).slice(0, 4).map(x => ({ id: String(x.id).slice(0, 6), vencimento: String(x.dueDate || '').slice(0, 10), total: x.totalAmount }));
        } catch (e) { c.faturas = 'erro: ' + e.message; }
        for (const t of await todasTransacoes(apiKey, conta.id, desde)) {
          c.status[t.status || '?'] = (c.status[t.status || '?'] || 0) + 1;
          // amostra dos campos de nome quando a descrição é genérica (para ver onde o banco põe o nome da loja)
          if (c.exemplos.length < 3 && GENERICO.test(t.description || '') && String(t.date) >= new Date(Date.now() - 20 * 864e5).toISOString()) {
            c.exemplos.push({ description: t.description || null, descriptionRaw: t.descriptionRaw || null,
              merchant: t.merchant ? (t.merchant.businessName || t.merchant.name || null) : null, outros: Object.keys(t).join(',') });
          }
          const cc = t.creditCardMetadata || {};
          const bid = cc.billId ? String(cc.billId).slice(0, 6) : `sem fatura (${t.status || '?'})`;
          const d = String(t.date).slice(0, 10);
          const g = c.grupos[bid] = c.grupos[bid] || { n: 0, de: d, ate: d, parcelas: 0, soma: 0 };
          g.n++; if (d < g.de) g.de = d; if (d > g.ate) g.ate = d;
          if (cc.totalInstallments > 1) g.parcelas++;
          if (t.type === 'DEBIT') g.soma = Math.round((g.soma + Math.abs(valorEmReais(t))) * 100) / 100;
        }
        r.contas.push(c);
      }
    } catch (e) { r.erro = e.message; }
    saida.push(r);
  }
  return { diagnostico: saida };
}

async function autenticar(env) {
  const r = await fetch(`${API}/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId: env.PLUGGY_CLIENT_ID, clientSecret: env.PLUGGY_CLIENT_SECRET }),
  });
  if (!r.ok) throw new Error('auth');
  return (await r.json()).apiKey;
}

async function get(apiKey, caminho) {
  const r = await fetch(API + caminho, { headers: { 'X-API-KEY': apiKey } });
  if (!r.ok) {
    let msg = '';
    try { const j = await r.json(); msg = j.message || j.code || ''; } catch (e) {}
    throw new Error(`${caminho.split('?')[0]} → ${r.status} ${msg}`);
  }
  return r.json();
}

// GET /v2/transactions: paginação por cursor (o /transactions antigo foi desativado pela Pluggy).
// A Pluggy manda em "next" o resto do endereço da próxima página: GET /v2/transactions{next}.
async function todasTransacoes(apiKey, contaId, desde) {
  const lista = [];
  let caminho = `/v2/transactions?accountId=${contaId}&dateFrom=${desde}T00:00:00.000Z`;
  for (let pagina = 1; pagina <= 30; pagina++) {
    const r = await get(apiKey, caminho);
    lista.push(...(r.results || []));
    const next = r.next;
    if (!next) break;
    if (/^https?:/.test(next)) { const u = new URL(next); caminho = u.pathname + u.search; }
    else if (next.startsWith('/')) caminho = next;
    else if (next.startsWith('?') || next.startsWith('&')) caminho = '/v2/transactions' + (next.startsWith('&') ? '?' + next.slice(1) : next);
    else caminho = `/v2/transactions?accountId=${contaId}&dateFrom=${desde}T00:00:00.000Z&after=${encodeURIComponent(next)}`;
  }
  return lista;
}

function iguais(a, b) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
