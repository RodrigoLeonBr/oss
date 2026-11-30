const { Model, DataTypes } = require('sequelize');

class MapaProducao extends Model {
  static init(sequelize) {
    return super.init(
      {
        mapa_id: { type: DataTypes.CHAR(36), primaryKey: true, defaultValue: sequelize.literal('(UUID())') },
        indicador_id: { type: DataTypes.CHAR(36), allowNull: false },
        fonte: { type: DataTypes.ENUM('sia', 'sih', 'bpi', 'aih', 'bpa', 'apac', 'diarias'), allowNull: false, defaultValue: 'sia' },
        tipo_filtro: { type: DataTypes.ENUM('grupo', 'subgrupo', 'forma', 'procedimento'), allowNull: false },
        valor_filtro: { type: DataTypes.STRING(10), allowNull: false },
        cbo: { type: DataTypes.STRING(6), allowNull: true }, // prefixo: 4=família, 6=ocupação; null=sem restrição
        cid: { type: DataTypes.STRING(60), allowNull: true }, // CID-10 principal: "C00-C97,D00-D09"; null=sem restrição
        carater: { type: DataTypes.CHAR(2), allowNull: true }, // só bpi: 01 eletivo, 02 urgência
        paciente_onco: { type: DataTypes.TINYINT(1), allowNull: false, defaultValue: 0 }, // só bpi: OU paciente c/ APAC 0304
        rotulo: { type: DataTypes.STRING(80), allowNull: true }, // agrupa filtros na composição da ponte
        informativo: { type: DataTypes.TINYINT(1), allowNull: false, defaultValue: 0 }, // 1 = fora do total
        deduz: { type: DataTypes.TINYINT(1), allowNull: false, defaultValue: 0 }, // 1 = subtrai do total (composição negativa)
        denominador: { type: DataTypes.TINYINT(1), allowNull: false, defaultValue: 0 }, // 1 = soma no denominador (apurado = taxa)
        uti: { type: DataTypes.TINYINT(1), allowNull: false, defaultValue: 0 }, // 1 = só AIH com diárias de UTI (sih/aih)
        especialidade: { type: DataTypes.CHAR(2), allowNull: true }, // especialidade do leito SIH (s_aih.ESPECIALIDADE): aih/diarias
        ativo: { type: DataTypes.TINYINT(1), allowNull: false, defaultValue: 1 },
      },
      {
        sequelize,
        modelName: 'mapa_producao',
        tableName: 'tb_mapa_producao',
        timestamps: true,
        createdAt: 'criado_em',
        updatedAt: 'atualizado_em',
      },
    );
  }

  static associate(models) {
    this.belongsTo(models.indicador, { foreignKey: 'indicador_id', as: 'indicador' });
  }
}

module.exports = MapaProducao;
