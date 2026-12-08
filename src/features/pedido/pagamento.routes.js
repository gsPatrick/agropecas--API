'use strict';

const { Router } = require('express');
const controller = require('./pedido.controller');
const { autenticar, autorizar, rateLimit } = require('../../middlewares');

/**
 * Entrada pública do Mercado Pago (`/v1/pagamentos`).
 *
 * Sem `autenticar` — quem chama é o MP. A proteção é a assinatura
 * `x-signature` (conferida no controller) e, por cima dela, a regra de que
 * nada é aceito sem reconsultar o pagamento na API do MP.
 *
 * Sem rate limit por IP: os IPs do MP são poucos e compartilhados, e
 * limitar aqui derrubaria notificação legítima em dia de muitas vendas.
 */

const router = Router();

router.post('/webhook', controller.webhook);

/* conexão do vendedor com o Mercado Pago. O retorno é público de propósito:
   o navegador volta do MP sem token; a identidade vem do `state` assinado */
router.get('/conectar/retorno', rateLimit.leitura(), controller.conexaoMpRetorno);
router.get('/conexao', autenticar, rateLimit.leitura(), autorizar('repasse.configurar_pix'), controller.conexaoMp);
router.post('/conexao/iniciar', autenticar, rateLimit.escrita(), autorizar('repasse.configurar_pix'), controller.conexaoMpIniciar);
router.delete('/conexao', autenticar, rateLimit.escrita(), autorizar('repasse.configurar_pix'), controller.conexaoMpDesconectar);

module.exports = router;
