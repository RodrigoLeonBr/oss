const { Model, DataTypes } = require('sequelize');

// Leitos por setor da unidade, com vigência. indicador_id liga o setor à taxa de ocupação
// que ele compõe (vários setores somam no mesmo indicador). origem = documento do vault.
class Leito extends Model {
  static init(sequelize) {
    return super.init(
      {
        leito_id: { type: DataTypes.CHAR(36), primaryKey: true, defaultValue: sequelize.literal('(UUID())') },
        unidade_id: { type: DataTypes.CHAR(36), allowNull: false },
        indicador_id: { type: DataTypes.CHAR(36), allowNull: true },
        setor: { type: DataTypes.STRING(80), allowNull: false },
        conferencia: { type: DataTypes.STRING(60), allowNull: true }, // mesmo rótulo = conferência conjunta
        quantidade: { type: DataTypes.INTEGER, allowNull: false },
        vigencia_inicio: { type: DataTypes.DATEONLY, allowNull: false },
        vigencia_fim: { type: DataTypes.DATEONLY, allowNull: true },
        origem: { type: DataTypes.STRING(255), allowNull: true },
        observacao: { type: DataTypes.TEXT, allowNull: true },
        ativo: { type: DataTypes.TINYINT(1), allowNull: false, defaultValue: 1 },
      },
      {
        sequelize,
        modelName: 'leito',
        tableName: 'tb_leito',
        timestamps: true,
        createdAt: 'criado_em',
        updatedAt: 'atualizado_em',
      },
    );
  }

  static associate(models) {
    this.belongsTo(models.unidade, { foreignKey: 'unidade_id', as: 'unidade' });
    this.belongsTo(models.indicador, { foreignKey: 'indicador_id', as: 'indicador' });
  }
}

module.exports = Leito;
