function planilhaId_() {
  const id = PropertiesService.getScriptProperties().getProperty("MOBI_PLANILHA");
  if (!id) throw erroApi_("CONFIG", "A planilha ainda precisa ser configurada.");
  return id;
}
const CAMPOS = {
  Veiculos: ['placa','modelo','kmBase'],
  Motoristas: ['nome','cnh','telefone','meta'],
  Lancamentos: ['data','veiculo','motorista','kmInicial','kmFinal','km','tipoCombustivel','combustivel','receita','despesa','pedagio','rota','observacoes','litros','media'],
  Manutencoes: ['data','veiculo','kmManutencao','servico','oficina','valor','proxKm','proxData','tipo']
};
const NUMERICOS = new Set(['kmBase','meta','kmInicial','kmFinal','km','combustivel','receita','despesa','pedagio','litros','media','kmManutencao','valor','proxKm']);
const DATAS = new Set(['data','proxData']);

function comBloqueio_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function valor_(campo, v, fuso) {
  if (v instanceof Date) return Utilities.formatDate(v, fuso, 'yyyy-MM-dd');
  if (v === '' || v === undefined || v === null) return NUMERICOS.has(campo) ? null : '';
  if (NUMERICOS.has(campo)) {
    const n = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'));
    if (!Number.isFinite(n)) throw Error('Número inválido na planilha: ' + campo);
    return n;
  }
  const s = String(v);
  if (DATAS.has(campo) && /^\d{2}\/\d{2}\/\d{4}$/.test(s)) return s.split('/').reverse().join('-');
  return s;
}

function estado_() {
  const ss = SpreadsheetApp.openById(planilhaId_());
  const tabelas = {}, dados = {};
  for (const [nome, campos] of Object.entries(CAMPOS)) {
    const aba = ss.getSheetByName(nome);
    if (!aba) throw Error('A aba ' + nome + ' precisa ser criada.');
    const range = aba.getDataRange();
    const values = range.getValues(), formulas = range.getFormulas();
    const headers = values[0].map(String);
    const colunas = {};
    let next = headers.reduce((n, h, i) => h ? i + 1 : n, 0);
    for (const c of campos) {
      const i = headers.indexOf(c);
      if (i >= 0 && headers.lastIndexOf(c) !== i) throw Error('Coluna duplicada em ' + nome + ': ' + c);
      colunas[c] = i < 0 ? next++ : i;
    }
    const linhas = [];
    for (let i = 1; i < values.length; i++) {
      if (campos.some(c => values[i][colunas[c]] !== '' && values[i][colunas[c]] !== undefined)) linhas.push(i);
    }
    dados[nome] = linhas.map(i => Object.fromEntries(campos.map(c => [c, valor_(c, values[i][colunas[c]], ss.getSpreadsheetTimeZone())])));
    tabelas[nome] = {id:aba.getSheetId(), headers, values, formulas, linhas, colunas, maxRows:aba.getMaxRows(), maxCols:aba.getMaxColumns()};
  }
  const rev = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    JSON.stringify(Object.values(tabelas).map(t => [t.values,t.formulas]))));
  return {rev, tabelas, dados};
}

function lerMobiFrota_() {
  return comBloqueio_(() => { const s = estado_(); return {rev:s.rev,dados:s.dados}; });
}

function escreverMobiFrota_(rev, dados, exclusao) {
  return comBloqueio_(() => {
    const s = estado_();
    if (rev !== s.rev) throw erroApi_('CONFLITO', 'A planilha mudou. Atualize os dados e tente novamente.');
    const requests = [];
    function celula(t, linha, coluna, v) {
      if (t.formulas[linha] && t.formulas[linha][coluna]) throw erroApi_('FORMULA', 'A alteração atingiria uma fórmula. Operação cancelada.');
      const userEnteredValue = v === '' || v === null ? undefined
        : typeof v === 'number' ? {numberValue:v} : {stringValue:v};
      requests.push({updateCells:{start:{sheetId:t.id,rowIndex:linha,columnIndex:coluna},
        rows:[{values:[userEnteredValue ? {userEnteredValue} : {}]}],fields:'userEnteredValue'}});
    }
    if (exclusao?.aba === 'Veiculos' || exclusao?.aba === 'Motoristas') {
      if (exclusao.cascata !== true) throw erroApi_('ATUALIZAR', 'Atualize o aplicativo antes de excluir este cadastro.');
      const {aba, indice} = exclusao;
      const cadastro = s.dados[aba];
      const item = cadastro[indice];
      if (!Number.isInteger(indice) || !item) throw erroApi_('REGISTRO', 'Selecione um cadastro válido.');
      const veiculo = aba === 'Veiculos';
      const chave = veiculo ? 'placa' : 'nome';
      const identificador = item[chave];
      if (!identificador || cadastro.some((outro, i) => i !== indice && outro[chave] === identificador)) {
        throw erroApi_('REGISTRO', 'O identificador está vazio ou repetido. Corrija o cadastro antes de excluir.');
      }
      function limparRegistro(nome, i) {
        const tabela = s.tabelas[nome];
        for (const campo of CAMPOS[nome]) {
          const coluna = tabela.colunas[campo];
          if (tabela.headers[coluna] === campo) celula(tabela, tabela.linhas[i], coluna, null);
        }
      }
      limparRegistro(aba, indice);
      const referencia = veiculo ? 'veiculo' : 'motorista';
      s.dados.Lancamentos.forEach((registro, i) => {
        if (registro[referencia] === identificador) limparRegistro('Lancamentos', i);
      });
      if (veiculo) s.dados.Manutencoes.forEach((registro, i) => {
        if (registro.veiculo === identificador) limparRegistro('Manutencoes', i);
      });
      Sheets.Spreadsheets.batchUpdate({requests}, planilhaId_());
      const novo = estado_();
      return {rev:novo.rev,dados:novo.dados};
    }
    for (const [nome, campos] of Object.entries(CAMPOS)) {
      const t = s.tabelas[nome], anterior = s.dados[nome], atual = dados && dados[nome];
      const apagar = exclusao && exclusao.aba === nome ? exclusao.indice : null;
      if (apagar !== null && (!Number.isInteger(apagar) || apagar < 0 || apagar >= anterior.length)) throw Error('Selecione um registro válido.');
      const linhas = t.linhas.filter((_,i) => i !== apagar), originais = anterior.filter((_,i) => i !== apagar);
      if (!Array.isArray(atual) || atual.length < originais.length || atual.length > originais.length + 1) throw Error('Quantidade de registros inválida.');
      const maxCol = Math.max(...Object.values(t.colunas));
      if (maxCol >= t.maxCols) requests.push({appendDimension:{sheetId:t.id,dimension:'COLUMNS',length:maxCol+1-t.maxCols}});
      if (atual.length > linhas.length && t.values.length >= t.maxRows) requests.push({appendDimension:{sheetId:t.id,dimension:'ROWS',length:1}});
      if (apagar !== null) for (const c of campos) celula(t,t.linhas[apagar],t.colunas[c],null);
      for (let i=0;i<atual.length;i++) {
        const registro = atual[i];
        if (!registro || typeof registro !== 'object') throw Error('Registro inválido.');
        for (const c of campos) {
          const v = registro[c] === undefined ? (originais[i]?.[c] ?? null) : registro[c];
          if (v !== null && (NUMERICOS.has(c) ? typeof v !== 'number' || !Number.isFinite(v) : typeof v !== 'string' || v.length > 8000)) throw Error('Campo inválido: ' + c);
          const normal = v === null && !NUMERICOS.has(c) ? '' : v;
          if (originais[i]?.[c] === normal && i < linhas.length) continue;
          const col = t.colunas[c];
          if (t.headers[col] !== c) {
            celula(t,0,col,c);
            t.headers[col] = c;
          }
          celula(t,linhas[i] ?? t.values.length,col,normal);
        }
      }
    }
    if (requests.length) Sheets.Spreadsheets.batchUpdate({requests}, planilhaId_());
    const novo = estado_();
    return {rev:novo.rev,dados:novo.dados};
  });
}
