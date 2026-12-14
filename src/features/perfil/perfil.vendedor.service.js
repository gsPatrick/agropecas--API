'use strict';

const db = require('../../models');
const { exigir } = require('../../rbac');
const { erros } = require('../../utils/erros');
const auditoria = require('../auditoria/auditoria.service');
const cachePerfil = require('./perfil.cache');

/**
 * Conta de quem só compra (`cliente`) passando a anunciar.
 *
 * O `tipo` segue bloqueado na edição comum do perfil: a única troca permitida
 * é esta, de ida, a pedido do próprio titular. Trocar entre tipos vendedores
 * deixaria colunas de um tipo preenchidas em outro.
 */
async function virarVendedor(perfil, { tipo }, contexto) {
  exigir(contexto, 'perfil.editar', { donoId: perfil.usuario_id });

  if (perfil.tipo !== 'cliente') {
    throw erros.conflito('Esta conta já pode anunciar.', { code: 'PERFIL_JA_ANUNCIA' });
  }

  const patch = { tipo, ultima_atividade_em: new Date() };
  if (tipo === 'loja') patch.nome_fantasia = perfil.nome_exibicao;
  if (tipo === 'prestador') patch.atende_no_campo = true;

  await db.Perfil.update(patch, { where: { id: perfil.id, tipo: 'cliente' } });
  await cachePerfil.invalidar(perfil);

  await auditoria.registrar(contexto, {
    acao: 'editar',
    entidade: 'perfis',
    entidadeId: perfil.id,
    antes: { tipo: 'cliente' },
    depois: { tipo },
  });
}

module.exports = { virarVendedor };
