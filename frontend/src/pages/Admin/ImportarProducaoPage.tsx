import { useState, useEffect, useCallback } from 'react'
import { DatabaseZap, RefreshCw, Search, Download } from 'lucide-react'
import { useApi } from '../../hooks/useApi'
import { usePermission } from '../../hooks/usePermission'

type Sistema = 'sia' | 'sih'
interface ItemConf { chave: string; producao: number; gravado: number }
interface Carga {
  carga_id: string; sistema: Sistema; movimento: string; status: 'ok' | 'divergente' | 'erro'
  linhas_fato: number; concluido_em: string; usuario: string | null
  itens: string | ItemConf[] | null
  corpoSemCabecalho: string | Record<string, { linhas: number; aihs: number; qt: number }> | null
  bpaIFonte: string | Record<string, string> | null
}
interface Listagem { desde: string; cargas: Carga[] }
interface Situacao { sistema: Sistema; movimento: string; situacao: 'novo' | 'alterado' | 'igual' }

const MESES = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12']
const fmtMov = (m: string) => `${m.slice(4)}/${m.slice(0, 4)}`
const json = <T,>(v: string | T | null): T | null => (typeof v === 'string' ? (JSON.parse(v) as T) : v)

function Detalhe({ c }: { c: Carga }) {
  const itens = json<ItemConf[]>(c.itens) ?? []
  const div = itens.filter((i) => i.producao !== i.gravado)
  const orf = json<Record<string, { aihs: number; linhas: number }>>(c.corpoSemCabecalho) ?? {}
  const bpaI = json<Record<string, string>>(c.bpaIFonte) ?? {}
  const semBpi = Object.entries(bpaI).filter(([, f]) => f !== 's_bpi').map(([cnes]) => cnes)
  return (
    <div className="text-xs space-y-0.5">
      {div.map((i) => <div key={i.chave} className="text-red-700">{i.chave}: producao {i.producao} × gravado {i.gravado}</div>)}
      {Object.entries(orf).map(([cnes, o]) => (
        <div key={cnes} className="opacity-70">{cnes}: {o.aihs} AIH(s) no corpo sem cabeçalho, fora da carga</div>
      ))}
      {semBpi.length > 0 && <div className="opacity-70">BPA-I sem s_bpi (sem caráter/onco): {semBpi.join(', ')}</div>}
    </div>
  )
}

export default function ImportarProducaoPage() {
  const { get, post } = useApi()
  const { canInsert } = usePermission('producao_importacao')
  const hoje = new Date()
  const [lista, setLista] = useState<Listagem | null>(null)
  const [situacao, setSituacao] = useState<Situacao[] | null>(null)
  const [ano, setAno] = useState(String(hoje.getFullYear()))
  const [mes, setMes] = useState(String(hoje.getMonth() + 1).padStart(2, '0'))
  const [sistemas, setSistemas] = useState<Sistema[]>(['sia', 'sih'])
  const [erro, setErro] = useState('')
  const [msg, setMsg] = useState('')
  const [ocupado, setOcupado] = useState<string | null>(null)

  const load = useCallback(async () => {
    setErro('')
    try {
      const res = await get<{ data: Listagem }>('/producao-importacao')
      setLista(res.data)
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao listar cargas.')
    }
  }, [get])

  useEffect(() => { void load() }, [load])

  const executar = async (rotulo: string, fn: () => Promise<void>) => {
    setOcupado(rotulo); setErro(''); setMsg('')
    try { await fn() } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha na operação.')
    } finally { setOcupado(null) }
  }

  const importar = (movimento: string, sis: Sistema[]) => executar(
    `Importando ${sis.map((s) => s.toUpperCase()).join(' e ')} do movimento ${fmtMov(movimento)}… pode levar alguns segundos.`,
    async () => {
      const res = await post<{ message: string }>('/producao-importacao/importar', { movimento, sistemas: sis })
      setMsg(res.message)
      setSituacao((s) => s?.map((x) => (x.movimento === movimento && sis.includes(x.sistema) ? { ...x, situacao: 'igual' } : x)) ?? null)
      await load()
    },
  )

  const verificar = () => executar('Comparando o banco producao com as cargas…', async () => {
    const res = await get<{ data: Situacao[] }>('/producao-importacao/verificar')
    setSituacao(res.data)
  })

  const toggle = (s: Sistema) => setSistemas((v) => (v.includes(s) ? v.filter((x) => x !== s) : [...v, s]))
  const busy = ocupado !== null
  const desde = lista?.desde ?? '202201'
  const anos = Array.from({ length: hoje.getFullYear() - +desde.slice(0, 4) + 1 }, (_, i) => String(+desde.slice(0, 4) + i))
  const pendentes = (situacao ?? []).filter((s) => s.situacao !== 'igual')

  return (
    <div className="p-6 space-y-6 max-w-5xl">
      <header className="flex items-center gap-3">
        <DatabaseZap size={22} />
        <div>
          <h1 className="text-xl font-semibold">Importar produção SUS</h1>
          <p className="text-sm opacity-70">
            Copia do banco <code>producao</code> (SIA e SIHD) a produção agregada dos CNES das unidades, sem dados de paciente.
            Escolha o <strong>movimento</strong> (mês de apresentação). Reimportar substitui o que havia daquele movimento.
          </p>
        </div>
      </header>

      {erro && <div className="rounded border border-red-300 bg-red-50 text-red-800 p-3 text-sm">{erro}</div>}
      {msg && <div className="rounded border border-green-300 bg-green-50 text-green-800 p-3 text-sm">{msg}</div>}
      {ocupado && <div className="text-sm opacity-80">{ocupado}</div>}

      {canInsert && (
        <section className="rounded border p-4 flex flex-wrap items-end gap-4">
          <label className="text-sm flex flex-col gap-1">Mês
            <select value={mes} onChange={(e) => setMes(e.target.value)} disabled={busy} className="border rounded px-2 py-1 min-w-24">
              {MESES.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label className="text-sm flex flex-col gap-1">Ano
            <select value={ano} onChange={(e) => setAno(e.target.value)} disabled={busy} className="border rounded px-2 py-1 min-w-24">
              {anos.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
          <fieldset className="text-sm flex gap-3 pb-1">
            {(['sia', 'sih'] as Sistema[]).map((s) => (
              <label key={s} className="flex items-center gap-1">
                <input type="checkbox" checked={sistemas.includes(s)} onChange={() => toggle(s)} disabled={busy} />
                {s === 'sia' ? 'SIA (BPA, APAC)' : 'SIHD (AIH)'}
              </label>
            ))}
          </fieldset>
          <button
            onClick={() => void importar(`${ano}${mes}`, sistemas)}
            disabled={busy || sistemas.length === 0 || `${ano}${mes}` < desde}
            className="px-3 py-1.5 rounded bg-blue-600 text-white text-sm disabled:opacity-50 flex items-center gap-1"
          >
            <Download size={14} /> Importar {fmtMov(`${ano}${mes}`)}
          </button>
        </section>
      )}

      <section className="space-y-2">
        <div className="flex gap-2">
          <button onClick={() => void verificar()} disabled={busy} className="px-3 py-1.5 rounded border text-sm flex items-center gap-1">
            <Search size={14} /> Verificar o que mudou no producao
          </button>
          <button onClick={() => void load()} disabled={busy} className="px-3 py-1.5 rounded border text-sm flex items-center gap-1">
            <RefreshCw size={14} /> Atualizar
          </button>
        </div>
        {situacao && (
          pendentes.length === 0
            ? <p className="text-sm text-green-700">Todas as cargas estão iguais ao banco producao.</p>
            : (
              <ul className="text-sm space-y-1">
                {pendentes.map((p) => (
                  <li key={`${p.sistema}${p.movimento}`} className="flex items-center gap-2">
                    <span className="font-mono">{p.sistema.toUpperCase()} {fmtMov(p.movimento)}</span>
                    <span className={p.situacao === 'novo' ? 'text-blue-700' : 'text-amber-700'}>
                      {p.situacao === 'novo' ? 'ainda não importado' : 'alterado no producao desde a última carga'}
                    </span>
                    {canInsert && (
                      <button onClick={() => void importar(p.movimento, [p.sistema])} disabled={busy} className="text-blue-700 underline disabled:opacity-50">
                        importar
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )
        )}
      </section>

      <section className="overflow-x-auto">
        <div style={{ minWidth: 720 }}>
          <table className="w-full text-sm border">
            <thead className="bg-gray-100 text-left">
              <tr>
                <th className="p-2">Movimento</th><th className="p-2">Sistema</th><th className="p-2">Situação</th>
                <th className="p-2 text-right">Linhas</th><th className="p-2">Importado em</th><th className="p-2">Conferência</th>
              </tr>
            </thead>
            <tbody>
              {(lista?.cargas ?? []).length === 0 && (
                <tr><td colSpan={6} className="p-3 opacity-60">Nenhuma importação ainda.</td></tr>
              )}
              {(lista?.cargas ?? []).map((c) => (
                <tr key={c.carga_id} className="border-t align-top">
                  <td className="p-2 font-mono">{fmtMov(c.movimento)}</td>
                  <td className="p-2">{c.sistema.toUpperCase()}</td>
                  <td className={`p-2 ${c.status === 'ok' ? 'text-green-700' : 'text-red-700'}`}>{c.status}</td>
                  <td className="p-2 text-right">{c.linhas_fato.toLocaleString('pt-BR')}</td>
                  <td className="p-2">{new Date(c.concluido_em).toLocaleString('pt-BR')}<div className="text-xs opacity-60">{c.usuario}</div></td>
                  <td className="p-2"><Detalhe c={c} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
