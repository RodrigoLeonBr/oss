export type FonteProducao = 'sia' | 'sih' | 'bpi' | 'aih' | 'bpa' | 'apac' | 'diarias'
export type TipoFiltro = 'grupo' | 'subgrupo' | 'forma' | 'procedimento'

export interface MapaRecord {
  mapa_id: string
  indicador_id: string
  fonte: FonteProducao
  tipo_filtro: TipoFiltro
  valor_filtro: string
  cbo: string | null
  cid: string | null
  rotulo: string | null
  informativo: number
  deduz: number
  denominador: number
  uti: number
  especialidade: string | null
  carater: string | null
  paciente_onco: number
  ativo: number
  indicador?: { nome: string; unidade?: { nome: string } }
}

export interface MapaFormData {
  indicadorId: string
  fonte: FonteProducao
  tipoFiltro: TipoFiltro
  valorFiltro: string
  cbo: string
  cid: string
  rotulo: string
  informativo: boolean
  deduz: boolean
  denominador: boolean
  uti: boolean
  especialidade: string
  carater: string
  pacienteOnco: boolean
}

/** Parcela do apurado por rótulo do mapa; informativo = fora do total. */
export interface ParcelaComposicao { rotulo: string; registrado: number; informativo: boolean }

export interface LinhaComparacao {
  indicadorId: string
  nome: string
  unidadeMedida: string | null
  informado: number | null
  registrado: number | null
  diferenca: number | null
  divergenciaPerc: number | null
  semMapeamento: boolean
  composicao: ParcelaComposicao[]
}

export interface Comparacao {
  competencia: string
  unidade: { id: string; nome: string; cnes: string }
  linhas: LinhaComparacao[]
}

// ── Confronto por período/escopo (/ponte-producao/periodo) ───────────────────
export interface LinhaConfronto {
  indicadorId: string
  codigo: string
  nome: string
  unidadeMedida: string | null
  informado: number | null
  registrado: number | null
  diferenca: number | null
  divergenciaPerc: number | null
  semMapeamento: boolean
  composicao: ParcelaComposicao[]
}
export interface Subtotais { informado: number; registrado: number; diferenca: number }
export interface UnidadeConfronto {
  unidadeId: string
  nome: string
  sigla: string
  cnes: string | null
  semCnes: boolean
  linhas: LinhaConfronto[]
  subtotais: Subtotais
}
export interface ContratoConfronto {
  contratoId: string
  numero: string
  unidades: UnidadeConfronto[]
}
export interface ConfrontoPeriodo {
  periodo: string
  janela: { inicio: string; fim: string; meses: number; anual: boolean }
  escopo: string
  totais: Subtotais
  contratos: ContratoConfronto[]
}

export const COMPRIMENTO_FILTRO: Record<TipoFiltro, number> = {
  grupo: 2, subgrupo: 4, forma: 6, procedimento: 10,
}

export const TIPO_FILTRO_LABEL: Record<TipoFiltro, string> = {
  grupo: 'Grupo (2 díg)',
  subgrupo: 'Subgrupo (4 díg)',
  forma: 'Forma de organização (6 díg)',
  procedimento: 'Procedimento (10 díg)',
}

export function unwrap<T>(res: T | { data: T }): T {
  if (res && typeof res === 'object' && 'data' in (res as object)) return (res as { data: T }).data
  return res as T
}

export function fmtNum(v: number | null): string {
  if (v === null || v === undefined) return '—'
  return v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })
}
