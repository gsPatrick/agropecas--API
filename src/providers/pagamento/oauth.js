'use strict';

const crypto = require('crypto');
const config = require('../../config');
const { AppError } = require('../../utils/erros');

/**
 * OAuth do Mercado Pago — o vendedor autoriza a plataforma a criar cobranças
 * em nome dele (split 1:1).
 *
 *   1. `urlAutorizacao` → o vendedor entra no Mercado Pago e autoriza;
 *   2. o MP volta no `redirect_uri` com `code` e o `state` que mandamos;
 *   3. `trocarCodigo` troca o `code` pelos tokens do vendedor;
 *   4. `renovar` pega um token novo antes de o atual vencer (~180 dias).
 *
 * O `state` é assinado (HMAC) e expira: é ele que diz, na volta, QUEM está
 * conectando — sem confiar em nada que venha na URL além da assinatura.
 */

const AUTORIZAR = 'https://auth.mercadopago.com.br/authorization';
const TOKEN = 'https://api.mercadopago.com/oauth/token';
const VALIDADE_STATE_MS = 15 * 60 * 1000;

const configurado = () => Boolean(config.pagamento.clientId && config.pagamento.clientSecret);

const redirectUri = () => `${config.app.url}${config.app.apiPrefix}/v1/pagamentos/conectar/retorno`;

const assinar = (corpo) =>
  crypto.createHmac('sha256', config.seguranca.jwtSecret).update(corpo).digest('base64url');

function gerarState(usuarioId) {
  const corpo = `${usuarioId}.${Date.now() + VALIDADE_STATE_MS}`;
  return `${corpo}.${assinar(corpo)}`;
}

/** devolve o id do usuário, ou null se a assinatura ou o prazo não conferem */
function lerState(state) {
  const partes = String(state || '').split('.');
  if (partes.length !== 3) return null;
  const [usuarioId, expira, assinatura] = partes;
  const esperado = assinar(`${usuarioId}.${expira}`);
  const a = Buffer.from(assinatura);
  const b = Buffer.from(esperado);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  if (Number(expira) < Date.now()) return null;
  return usuarioId;
}

function urlAutorizacao(usuarioId) {
  if (!configurado()) {
    throw new AppError('Conexão com o Mercado Pago indisponível no momento.', 503, 'MP_OAUTH_INDISPONIVEL');
  }
  const params = new URLSearchParams({
    client_id: config.pagamento.clientId,
    response_type: 'code',
    platform_id: 'mp',
    state: gerarState(usuarioId),
    redirect_uri: redirectUri(),
  });
  return `${AUTORIZAR}?${params.toString()}`;
}

async function chamarToken(corpo) {
  const resposta = await fetch(TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_id: config.pagamento.clientId,
      client_secret: config.pagamento.clientSecret,
      ...corpo,
    }),
  });
  const dados = await resposta.json().catch(() => ({}));
  if (!resposta.ok || !dados.access_token) {
    console.error('[pagamento] oauth recusado:', resposta.status, dados.error || dados.message || '');
    throw new AppError('O Mercado Pago não autorizou a conexão. Tente de novo.', 502, 'MP_OAUTH_RECUSADO');
  }
  return {
    accessToken: dados.access_token,
    refreshToken: dados.refresh_token || null,
    publicKey: dados.public_key || null,
    mpUserId: String(dados.user_id),
    expiraEm: dados.expires_in ? new Date(Date.now() + Number(dados.expires_in) * 1000) : null,
  };
}

const trocarCodigo = (code) =>
  chamarToken({ grant_type: 'authorization_code', code, redirect_uri: redirectUri() });

const renovar = (refreshToken) => chamarToken({ grant_type: 'refresh_token', refresh_token: refreshToken });

module.exports = { configurado, urlAutorizacao, lerState, trocarCodigo, renovar };
