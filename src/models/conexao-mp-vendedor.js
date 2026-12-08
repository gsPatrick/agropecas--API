'use strict';

/**
 * Conta do Mercado Pago de um vendedor, conectada por OAuth (split).
 * `access_token` e `refresh_token` cifrados; só o provider de pagamento lê o
 * valor real, e a API devolve ao vendedor apenas se está conectado.
 */
module.exports = (sequelize, DataTypes) => {
  const ConexaoMpVendedor = sequelize.define(
    'ConexaoMpVendedor',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      usuario_id: { type: DataTypes.UUID, allowNull: false, unique: true },
      mp_user_id: { type: DataTypes.STRING(30), allowNull: false },
      access_token: { type: DataTypes.TEXT, allowNull: false },
      refresh_token: { type: DataTypes.TEXT, allowNull: true },
      public_key: { type: DataTypes.STRING(120), allowNull: true },
      expira_em: { type: DataTypes.DATE, allowNull: true },
      status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: 'ativa' },
      conectada_em: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    },
    { tableName: 'conexoes_mp_vendedor', paranoid: false }
  );

  return ConexaoMpVendedor;
};
