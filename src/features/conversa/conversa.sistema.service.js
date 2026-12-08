'use strict';

const db = require('../../models');
const tempoReal = require('../../tempo-real');
const inicio = require('./conversa.inicio.service');
const mapper = require('./conversa.mapper');
const { previa } = require('./conversa.mensagem.service');

/**
 * Mensagens do SISTEMA dentro da conversa.
 *
 * Não passam por `conversa.mensagem.service.enviar`: aquele caminho exige um
 * remetente participante, confere bloqueio e limpa texto de usuário. Aqui o
 * remetente é nulo e o texto é nosso. O caminho de envio do usuário continua
 * gravando só `tipo = 'texto'`, e é isso que torna a mensagem do sistema
 * inimitável: ninguém consegue produzir uma pela API pública.
 *
 * Idempotente por (conversa, evento, pedido): o webhook do Mercado Pago pode
 * chegar mais de uma vez e a mensagem não pode se repetir.
 */

const reais = (centavos) =>
  (Number(centavos) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

async function postar(conversa, { conteudo, metadados }) {
  const jaTem = await db.Mensagem.findOne({
    where: {
      conversa_id: conversa.id,
      tipo: 'sistema',
      [db.Sequelize.Op.and]: [
        db.sequelize.where(db.sequelize.literal("metadados->>'evento'"), metadados.evento),
        db.sequelize.where(db.sequelize.literal("metadados->>'pedidoId'"), metadados.pedidoId),
      ],
    },
    attributes: ['id'],
  });
  if (jaTem) return null;

  const agora = new Date();

  const mensagem = await db.sequelize.transaction(async (transacao) => {
    const criada = await db.Mensagem.create(
      { conversa_id: conversa.id, remetente_id: null, tipo: 'sistema', conteudo, metadados, entregue_em: agora },
      { transaction: transacao }
    );

    /* pagamento confirmado reabre uma conversa arquivada: é o que mantém
       comprador e vendedor se falando sobre a entrega */
    await db.Conversa.update(
      {
        ultima_mensagem_em: agora,
        ultima_mensagem_previa: previa(conteudo),
        ultima_mensagem_de: null,
        total_mensagens: db.Sequelize.literal('total_mensagens + 1'),
        ...(conversa.status === 'arquivada' ? { status: 'aberta' } : {}),
      },
      { where: { id: conversa.id }, transaction: transacao }
    );

    /* as duas pessoas têm algo novo para ler */
    await db.ConversaParticipante.increment('nao_lidas', {
      by: 1,
      where: { conversa_id: conversa.id },
      transaction: transacao,
    });

    return criada;
  });

  const evento = { conversaId: conversa.id, anuncioId: conversa.anuncio_id, mensagem: mapper.mensagem(mensagem) };
  tempoReal.paraConversa(conversa.id, tempoReal.EVENTOS.MENSAGEM_NOVA, evento);
  tempoReal.paraUsuario(conversa.anunciante_id, tempoReal.EVENTOS.MENSAGEM_NOVA, evento);
  tempoReal.paraUsuario(conversa.interessado_id, tempoReal.EVENTOS.MENSAGEM_NOVA, evento);

  return mensagem;
}

/**
 * Pagamento confirmado: abre (ou reaproveita) a conversa do comprador com o
 * vendedor sobre o anúncio e deixa lá o aviso do sistema.
 *
 * Falha aqui nunca desfaz o pagamento: quem chama trata o erro.
 */
async function pagamentoConfirmado(pedido) {
  let conversa = await inicio.existente(pedido.anuncio_id, pedido.comprador_id);

  if (!conversa) {
    const anuncio = await db.Anuncio.findByPk(pedido.anuncio_id, { attributes: ['id', 'usuario_id'] });
    if (!anuncio) return null;
    ({ conversa } = await inicio.criar(anuncio, pedido.comprador_id));
  }

  if (conversa.status === 'bloqueada') return null;

  return postar(conversa, {
    conteudo:
      `Pagamento confirmado. Pedido ${pedido.codigo}: "${pedido.titulo}", ` +
      `${pedido.quantidade} un., total de ${reais(pedido.valor_total_centavos)}.\n` +
      (pedido.conexao_vendedor_id
        ? 'O valor já foi enviado ao vendedor pelo Mercado Pago. '
        : 'O valor fica protegido pela AgroPeças MT até o comprador confirmar o recebimento. ') +
      'Combinem por aqui a retirada ou a entrega.',
    metadados: { evento: 'pagamento_confirmado', pedidoId: pedido.id, codigo: pedido.codigo },
  });
}

module.exports = { pagamentoConfirmado };
