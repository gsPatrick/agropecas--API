'use strict';

/**
 * Conta do Mercado Pago de cada VENDEDOR (split de pagamentos).
 *
 * O vendedor autoriza a plataforma por OAuth; a cobrança é criada com o token
 * DELE e a comissão da plataforma vai em `marketplace_fee`. O dinheiro cai
 * direto na conta do vendedor, sem passar pela da plataforma.
 *
 * Tokens ficam CIFRADOS (`utils/cifra.js`). `pedidos.conexao_vendedor_id`
 * grava em qual conexão a cobrança foi criada: consulta e estorno usam o
 * token do mesmo vendedor.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const tabelas = await queryInterface.showAllTables({ transaction });

      if (!tabelas.includes('conexoes_mp_vendedor')) {
        await queryInterface.createTable(
          'conexoes_mp_vendedor',
          {
            id: { type: Sequelize.UUID, primaryKey: true, defaultValue: Sequelize.literal('gen_random_uuid()') },
            usuario_id: {
              type: Sequelize.UUID,
              allowNull: false,
              unique: true,
              references: { model: 'usuarios', key: 'id' },
              onDelete: 'CASCADE',
            },
            mp_user_id: { type: Sequelize.STRING(30), allowNull: false },
            access_token: { type: Sequelize.TEXT, allowNull: false },
            refresh_token: { type: Sequelize.TEXT, allowNull: true },
            public_key: { type: Sequelize.STRING(120), allowNull: true },
            expira_em: { type: Sequelize.DATE, allowNull: true },
            status: { type: Sequelize.STRING(12), allowNull: false, defaultValue: 'ativa' },
            conectada_em: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('NOW()') },
            criado_em: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('NOW()') },
            atualizado_em: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('NOW()') },
          },
          { transaction }
        );
      }

      const pedidos = await queryInterface.describeTable('pedidos', { transaction });
      if (!pedidos.conexao_vendedor_id) {
        await queryInterface.addColumn(
          'pedidos',
          'conexao_vendedor_id',
          { type: Sequelize.UUID, allowNull: true, references: { model: 'conexoes_mp_vendedor', key: 'id' }, onDelete: 'SET NULL' },
          { transaction }
        );
      }
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.removeColumn('pedidos', 'conexao_vendedor_id', { transaction });
      await queryInterface.dropTable('conexoes_mp_vendedor', { transaction });
    });
  },
};
