"""Extrai o formulário de contas financeiras da INDSH (xlsx, uma conta bancária por arquivo) para <stem>.indsh.json.

Uso: python src/db/extraiFinanceiroIndsh.py <AAAA-MM> <arquivo.xlsx>...
  O mês vem de quem chama (pasta do mês): o "Período da PC" das planilhas tem rótulos errados (FEVEIRO, 2027-02...).
Lê as abas 1 (conciliação), 1.2 (repasse), 2 (despesa linha a linha) e 3 (total por subcódigo).
Saída crua + avisos; validação e gravação ficam em carregaFinanceiroIndsh.js.
O "geral" não é lido: só soma a conciliação e a aba 3 dele cobre apenas o custeio.
"""
import json
import re
import sys
import unicodedata
import warnings
from datetime import date, datetime
from pathlib import Path

import openpyxl

warnings.filterwarnings('ignore')
TIPOS = {'CUSTEIO': 'custeio', 'INVESTIMENTO': 'investimento', 'PROVISAO': 'provisao'}
# rótulo (sem acento, sem "(+)") da aba 1 -> campo
CONCILIACAO = {
    'SALDO ANTERIOR': 'saldo_ant_cc',
    'SALDO ANTERIOR DA APLICACAO': 'saldo_ant_aplic',
    'DEPOSITOS DE CLIENTES': 'depositos',
    'DEVOLUCAO ENTRE CONTAS PROPRIAS': 'devolucao_contas',
    'PAGAMENTOS/TRANSFERENCIAS': 'pagamentos',
    'CHEQUE NAO APRESENTADO': 'cheque_nao_apresentado',
    'DESPESAS BANCARIAS': 'despesas_bancarias',
    'OUTRAS ENTRADAS/DEVOLUCAO DE VALORES PAGOS A MAIOR': 'outras_entradas',
    'APLICACAO FINANCEIRA': 'aplicacao',
    'RESGATE DE APLICACAO FINANCEIRA': 'resgate',
    'RENDIMENTOS DE APLICACAO FINANCEIRA': 'rendimentos',
    'DESPESAS COM APLICACAO FINANCEIRA': 'despesas_aplicacao',
    'ESTORNO DE VALOR DA CONTA CORRENTE': 'estorno',
    'SALDO ATUAL DA CONTA CORRENTE': 'saldo_cc',
    'SALDO ATUAL DA APLICACAO FINANCEIRA': 'saldo_aplic',
    'SALTO ATUAL': 'saldo_total',
}


def sem_acento(s):
    return unicodedata.normalize('NFKD', str(s)).encode('ascii', 'ignore').decode().upper().strip()


def num(v):
    return round(float(v), 2) if isinstance(v, (int, float)) and not isinstance(v, bool) else 0.0


def txt(v):
    return '' if v is None else str(v).strip()


def data(v):
    if isinstance(v, (datetime, date)):
        return v.strftime('%Y-%m-%d')
    m = re.fullmatch(r'(\d\d)/(\d\d)/(\d{4})', txt(v))
    return f'{m[3]}-{m[2]}-{m[1]}' if m else None


def aba(wb, prefixo):
    achadas = [w for w in wb.worksheets if w.title.startswith(prefixo)]
    if len(achadas) != 1:
        raise SystemExit(f'aba "{prefixo}*": {len(achadas)} encontradas')
    return achadas[0]


def doc(v):
    t = txt(v)
    return t[:-2] if re.fullmatch(r'\d+\.0', t) else t


def le_arquivo(caminho, mes):
    wb = openpyxl.load_workbook(caminho, data_only=True)
    avisos = []
    a1 = aba(wb, '1.DEMON')
    contas = [(sem_acento(a1.cell(r, 1).value), sem_acento(a1.cell(r, 3).value), txt(a1.cell(r, 8).value),
               doc(a1.cell(r, 6).value), txt(a1.cell(r, 7).value))
              for r in range(11, 16) if a1.cell(r, 6).value not in (None, '')]
    if len(contas) != 1:
        raise SystemExit(f'{caminho.name}: esperava 1 conta com banco preenchido na aba 1, achei {len(contas)}')
    fonte_recurso, tipo, numero, banco, agencia = contas[0]
    if tipo not in TIPOS:
        raise SystemExit(f'{caminho.name}: tipo de conta "{tipo}" desconhecido')
    out = {'arquivo': caminho.name, 'mes': f'{mes}-01', 'fonte_recurso': fonte_recurso.lower(),
           'conta': TIPOS[tipo], 'banco': banco, 'agencia': agencia, 'numero': re.sub(r'[^0-9A-Za-z]', '', numero).upper(),
           'conciliacao': {}, 'repasses': [], 'lancamentos': [], 'subcodigos': {}, 'total_aba3': None,
           'avisos': avisos}

    for r in range(18, 40):
        rotulo = sem_acento(txt(a1.cell(r, 1).value))
        # prefixo mais longo ganha ("SALDO ANTERIOR" x "SALDO ANTERIOR DA APLICACAO"); depois dele vêm "(CONVENIOS):", "(+)"...
        chave = max((k for k in CONCILIACAO if rotulo.startswith(k)), key=len, default=None)
        if chave:
            out['conciliacao'][CONCILIACAO[chave]] = num(a1.cell(r, 3).value)
    faltam = set(CONCILIACAO.values()) - set(out['conciliacao'])
    if faltam:
        raise SystemExit(f'{caminho.name}: conciliação sem {sorted(faltam)}')

    # listas da aba 1.1: o resumo da aba 1 às vezes vem zerado com a lista preenchida (provisão fev/26)
    out['entradas'] = {'depositos': 0.0, 'devolucao_contas': 0.0, 'outras_entradas': 0.0}
    secao = None
    for row in aba(wb, '1.1').iter_rows(min_row=30, values_only=True):
        rot = sem_acento(txt(row[0]))
        if rot.startswith('DEPOSITOS DE CLIENTES'):
            secao = 'depositos'
        elif rot.startswith('DEVOLUCAO ENTRE CONTAS'):
            secao = 'devolucao_contas'
        elif rot.startswith('OUTRAS ENTRADAS'):
            secao = 'outras_entradas'
        elif rot.startswith(('RESGASTE', 'INVESTIMENTO', 'PAGAMENTOS')):
            secao = None
        elif secao and data(row[0]) and isinstance(row[4], (int, float)):
            out['entradas'][secao] = round(out['entradas'][secao] + row[4], 2)

    a12 = aba(wb, '1.2')
    for r in range(22, 29):
        valor = a12.cell(r, 5).value
        if isinstance(valor, (int, float)) and valor:
            out['repasses'].append({'data': data(a12.cell(r, 3).value), 'documento': doc(a12.cell(r, 4).value),
                                    'valor': num(valor)})

    a2 = aba(wb, '2. DEMON')
    for r in range(9, a2.max_row + 1):
        linha = [a2.cell(r, c).value for c in range(1, 21)]
        valor = linha[13]
        if not isinstance(valor, (int, float)) or isinstance(valor, bool):
            continue
        # linha de total (rótulo "janeiro/00", conta "TOTAL"), sem data nem fornecedor
        if sem_acento(linha[12]) == 'TOTAL' or re.search(r'/00$', txt(linha[0])) or not any(linha[1:12]):
            continue
        sub = txt(linha[4])
        out['lancamentos'].append({
            'linha': r, 'data': data(linha[1]), 'subcodigo': sub or None, 'descricao': txt(linha[5]),
            'fornecedor': txt(linha[7]), 'cnpj': re.sub(r'\D', '', txt(linha[8])), 'documento': doc(linha[9]),
            'obs': txt(linha[10]), 'conta_saida': re.sub(r'[^0-9A-Za-z]', '', txt(linha[12])).upper(),
            'valor': num(valor)})

    a3 = aba(wb, '3.DEMON')
    for r in range(9, a3.max_row + 1):
        cod = a3.cell(r, 3).value
        if isinstance(cod, (int, float)) and not isinstance(cod, bool):
            # "1.10" vira 1.1 no Excel quando é número: o texto vem da coluna B (grupo) + posição; só usamos texto
            raise SystemExit(f'{caminho.name}: subcódigo numérico na linha {r} — formate como texto')
        if re.fullmatch(r'\d+\.\d+', txt(cod)):
            out['subcodigos'][txt(cod)] = num(a3.cell(r, 5).value)
    for r in range(a3.max_row, 8, -1):
        if isinstance(a3.cell(r, 5).value, (int, float)) and not txt(a3.cell(r, 3).value):
            out['total_aba3'] = num(a3.cell(r, 5).value)
            break
    periodo = sem_acento(txt(a3['A6'].value))
    nome_mes = ['JANEIRO', 'FEVEREIRO', 'MARCO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO',
                'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'][int(mes[5:7]) - 1]
    if nome_mes not in periodo:
        avisos.append(f'período da aba 3 "{txt(a3["A6"].value)}" não bate com a pasta ({mes})')
    return out


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    mes, *arquivos = sys.argv[1:]
    if not re.fullmatch(r'\d{4}-\d{2}', mes or ''):
        raise SystemExit('uso: extraiFinanceiroIndsh.py <AAAA-MM> <arquivo.xlsx>...')
    for a in arquivos:
        p = Path(a)
        d = le_arquivo(p, mes)
        destino = p.with_name(p.stem + '.indsh.json')
        destino.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding='utf-8')
        print(f"{p.name}: {d['fonte_recurso']}/{d['conta']} {d['numero']} {len(d['lancamentos'])} lançamentos, "
              f"{len(d['repasses'])} repasses, saldo {d['conciliacao']['saldo_total']} {d['avisos']}")
