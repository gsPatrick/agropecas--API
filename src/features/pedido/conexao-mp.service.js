'use strict';

const db = require('../../models');
const oauth = require('../../providers/pagamento/oauth');
const { cifrar, decifrar } = require('../../utils/cifra');
const { AppError } = require('../../utils/erros');

/**
 * Conexão do vendedor com o Mercado Pago (split).
 *
 * É o que habilita "Comprar" nos anúncios dele: sem conexão ativa não há
 * como receber pelo site, e o anúncio fica só com WhatsApp e chat.
 */

const RENOVAR_ANTES_MS = 7 * 24 * 60 * 60 * 1000;

const visao = (conexao) =>
  conexao && conexao.status === 'ativa'
    ? { conectado: true, mpUserId: conexao.mp_user_id, conectadaEm: conexao.conectada_em }
    : { conectado: false };

const doUsuario = (usuarioId) => db.ConexaoMpVendedor.findOne({ where: { usuario_id: usuarioId } });

/**
 * Dados públicos da conta do Mercado Pago (apelido, nome, e-mail), para o
 * painel mostrar COM QUAL conta o vendedor está conectado. Se o MP não
 * responder, a tela segue sem esses detalhes — nunca derruba a situação.
 */
async function dadosDaConta(conexao) {
  try {
    const cred = await credencial(conexao);
    if (!cred) return null;
    const resposta = await fetch('https://api.mercadopago.com/users/me', {
      headers: { Authorization: `Bearer ${cred.accessToken}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(4000),
    });
    if (!resposta.ok) return null;
    const d = await resposta.json();
    const nome = [d.first_name, d.last_name].filter(Boolean).join(' ').trim();
    return {
      apelido: d.nickname || null,
      nome: nome || null,
      email: d.email || null,
      pais: d.site_id || null,
    };
  } catch {
    return null;
  }
}

/** o que o painel mostra: só se há conexão, nunca token */
async function situacao(usuarioId) {
  const conexao = await doUsuario(usuarioId);
  const base = visao(conexao);
  if (base.conectado) base.conta = await dadosDaConta(conexao);
  return { ...base, disponivel: oauth.configurado() };
}

/**
 * Anunciar exige a conta do Mercado Pago conectada: sem ela o anúncio não
 * tem como ser comprado pelo site. Enquanto a plataforma não tem o OAuth
 * configurado, não há o que exigir.
 */
async function exigirConexao(usuarioId) {
  if (!oauth.configurado()) return;
  const conexao = await doUsuario(usuarioId);
  if (conexao?.status === 'ativa') return;
  throw new AppError(
    'Conecte sua conta do Mercado Pago para anunciar. É em Painel → Receber pagamentos.',
    422,
    'MP_CONEXAO_OBRIGATORIA'
  );
}

/** endereço do Mercado Pago para onde o front manda o vendedor */
async function iniciar(usuarioId) {
  return { url: oauth.urlAutorizacao(usuarioId) };
}

/**
 * Volta do OAuth. Devolve o id do usuário que conectou — o front é redirecionado
 * pelo controller conforme o resultado.
 */
async function concluir({ code, state }) {
  const usuarioId = oauth.lerState(state);
  if (!usuarioId) throw new AppError('Link de conexão inválido ou vencido. Comece de novo.', 400, 'MP_STATE_INVALIDO');
  if (!code) throw new AppError('O Mercado Pago não enviou a autorização.', 400, 'MP_SEM_CODIGO');

  const tokens = await oauth.trocarCodigo(code);

  const dados = {
    usuario_id: usuarioId,
    mp_user_id: tokens.mpUserId,
    access_token: await cifrar(tokens.accessToken),
    refresh_token: tokens.refreshToken ? await cifrar(tokens.refreshToken) : null,
    public_key: tokens.publicKey,
    expira_em: tokens.expiraEm,
    status: 'ativa',
    conectada_em: new Date(),
  };

  const existente = await doUsuario(usuarioId);
  if (existente) await existente.update(dados);
  else await db.ConexaoMpVendedor.create(dados);

  return usuarioId;
}

async function desconectar(usuarioId) {
  const conexao = await doUsuario(usuarioId);
  if (conexao) await conexao.update({ status: 'revogada' });
  return { conectado: false };
}

/**
 * Credencial para falar com o MP em nome do vendedor. Renova o token quando
 * falta pouco para vencer; se a renovação falha, a conexão é marcada como
 * revogada e o vendedor precisa reconectar.
 *
 * @returns {{ id, accessToken, mpUserId } | null}
 */
async function credencial(conexaoOuId, { permitirRevogada = false } = {}) {
  const conexao =
    typeof conexaoOuId === 'string' ? await db.ConexaoMpVendedor.findByPk(conexaoOuId) : conexaoOuId;
  if (!conexao) return null;
  if (conexao.status !== 'ativa' && !permitirRevogada) return null;

  let accessToken = await decifrar(conexao.access_token);

  const venceLogo = conexao.expira_em && new Date(conexao.expira_em).getTime() - Date.now() < RENOVAR_ANTES_MS;
  if (venceLogo && conexao.refresh_token && conexao.status === 'ativa') {
    try {
      const novos = await oauth.renovar(await decifrar(conexao.refresh_token));
      await conexao.update({
        access_token: await cifrar(novos.accessToken),
        refresh_token: novos.refreshToken ? await cifrar(novos.refreshToken) : conexao.refresh_token,
        expira_em: novos.expiraEm,
      });
      accessToken = novos.accessToken;
    } catch (erro) {
      console.error('[pagamento] não consegui renovar a conexão do vendedor:', conexao.usuario_id, erro.message);
      if (new Date(conexao.expira_em).getTime() < Date.now()) await conexao.update({ status: 'revogada' });
    }
  }

  return { id: conexao.id, accessToken, mpUserId: conexao.mp_user_id };
}

/** credencial da conexão ATIVA do vendedor, ou null */
async function credencialDoVendedor(vendedorId) {
  const conexao = await doUsuario(vendedorId);
  return conexao ? credencial(conexao) : null;
}

/** vários vendedores de uma vez: a vitrine precisa saber quais recebem pelo site */
async function quaisRecebemPeloSite(vendedorIds) {
  if (!vendedorIds.length) return new Set();
  const linhas = await db.ConexaoMpVendedor.findAll({
    where: { usuario_id: vendedorIds, status: 'ativa' },
    attributes: ['usuario_id'],
  });
  return new Set(linhas.map((l) => String(l.usuario_id)));
}

module.exports = { exigirConexao, situacao, iniciar, concluir, desconectar, credencial, credencialDoVendedor, quaisRecebemPeloSite };
