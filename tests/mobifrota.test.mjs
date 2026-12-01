
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, createHmac } from 'node:crypto';
import vm from 'node:vm';
import test from 'node:test';

const ler = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const app = ler('index.html');
const codigo = ler('backend/Codigo.gs') + '\n' + ler('backend/Api.gs');

function ambiente(firebase = {}) {
    const tabelas = [
        [['placa','modelo','kmBase','nota particular'], ['ABC1234','Van',120, 'preservar']],
        [['nome','cnh','telefone','meta'], ['Motorista','123','456',100]],
        [['data','veiculo','motorista','km','receita'], ['2026-11-29','ABC1234','Motorista',12,40]],
        [['data','veiculo','servico'], ['2026-11-29','ABC1234','Revisão']]
    ];
    const nomes = ['Veiculos','Motoristas','Lancamentos','Manutencoes'];
    const formulas = tabelas.map(() => ({}));
    const propriedades = new Map([
        ['MOBI_PLANILHA','planilha-ficticia'], ['MOBI_CHAVE','x'.repeat(48)],
        ['MOBI_EMAILS','teste@example.com'], ['MOBI_CLIENT_ID','id'],
        ['MOBI_CLIENT_SECRET','segredo-teste'], ['MOBI_REDIRECT','https://example.com/'],
        ['MOBI_FIREBASE_API_KEY','firebase-teste'], ['MOBI_FIREBASE_PROJECT','mobifrota-teste']
    ]);
    const props = { getProperty: k => propriedades.get(k), setProperty: (k, v) => propriedades.set(k, v) };
    let bloqueado = false;
    let gravacoes = 0;
    const context = vm.createContext({
        PropertiesService: { getScriptProperties: () => props },
        ContentService: { MimeType:{JSON:'json'}, createTextOutput: valor => ({ setMimeType: () => JSON.parse(valor) }) },
        LockService: { getScriptLock: () => ({
            waitLock() { assert.equal(bloqueado, false); bloqueado = true; },
            releaseLock() { assert.equal(bloqueado, true); bloqueado = false; }
        }) },
        UrlFetchApp: { fetch(url, options) {
            if (url.startsWith('https://identitytoolkit.googleapis.com/')) {
                assert.equal(url, 'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=firebase-teste');
                assert.deepEqual(Object.keys(JSON.parse(options.payload)), ['idToken']);
                const conta = {localId:'456',email:'teste@example.com',emailVerified:true,...firebase.conta};
                return {getResponseCode: () => firebase.status ?? 200, getContentText: () => JSON.stringify({users:[conta]})};
            }
            if (url.endsWith('/token')) {
                assert.equal(options.payload.code_verifier, 'a'.repeat(43));
                return { getResponseCode: () => 200, getContentText: () => '{"access_token":"acesso-ficticio"}' };
            }
            assert.equal(options.headers.Authorization, 'Bearer acesso-ficticio');
            return { getResponseCode: () => 200, getContentText: () => '{"sub":"123","email":"teste@example.com","email_verified":true}' };
        } },
        Utilities: {
            DigestAlgorithm: { SHA_256:'sha256' }, Charset:{UTF_8:'utf-8'},
            computeDigest: (alg, texto) => createHash(alg).update(texto).digest(),
            computeHmacSha256Signature: (texto, chave) => createHmac('sha256', chave).update(texto).digest(),
            base64EncodeWebSafe: x => Buffer.from(x).toString('base64url'),
            base64DecodeWebSafe: x => Buffer.from(x, 'base64url'),
            newBlob: x => ({getDataAsString: () => x.toString()})
        },
        SpreadsheetApp: { openById(id) {
            assert.equal(id, 'planilha-ficticia');
            return { getSpreadsheetTimeZone: () => 'America/Sao_Paulo', getSheetByName(nome) {
                const i = nomes.indexOf(nome);
                const rows = tabelas[i];
                const width = Math.max(...rows.map(row => row.length));
                return { getSheetId: () => i, getMaxRows: () => 100, getMaxColumns: () => 100,
                    getDataRange: () => ({
                        getValues: () => rows.map(row => Array.from({length:width}, (_, c) => row[c] ?? '')),
                        getFormulas: () => rows.map((_, r) => Array.from({length:width}, (_, c) => formulas[i][r + ':' + c] || ''))
                    })
                };
            } };
        } },
        Sheets: { Spreadsheets: { batchUpdate({ requests }, id) {
            assert.equal(bloqueado, true);
            assert.equal(id, 'planilha-ficticia');
            gravacoes++;
            for (const { updateCells } of requests) {
                const { sheetId, rowIndex, columnIndex } = updateCells.start;
                const value = updateCells.rows[0].values[0].userEnteredValue;
                const row = tabelas[sheetId][rowIndex] ??= [];
                row[columnIndex] = value?.stringValue ?? value?.numberValue ?? '';
            }
        } } }
    });
    vm.runInContext(codigo, context);
    const post = pedido => context.doPost({postData:{contents:JSON.stringify(pedido)}});
    const login = () => post({acao:'entrar', codigo:'teste', verifier:'a'.repeat(43)});
    const sessao = login().valor;
    const sessaoConvidado = email => context.criarSessao_({sub:'convidado',email}, props);
    return { post, login, sessao, sessaoConvidado, tabelas, formulas, propriedades, gravacoes: () => gravacoes };
}

test('só o proprietário gerencia acessos e não pode revogar a própria conta', () => {
    const a = ambiente();
    const { sessao } = a;
    a.propriedades.set('MOBI_ADMIN_EMAIL', 'teste@example.com');
    assert.deepEqual(a.post({acao:'perfil',sessao}).valor,{administrador:true});
    assert.equal(a.post({acao:'listarAcessos'}).codigo,'SESSAO');
    assert.equal(a.post({acao:'autorizarAcesso',sessao,email:'a@example.com,b@example.com'}).codigo,'EMAIL');
    const permitido = a.post({acao:'autorizarAcesso',sessao,email:'  Pessoa@Example.com  '});
    assert.deepEqual(permitido.valor.emails,['teste@example.com','pessoa@example.com']);
    const convidado = a.sessaoConvidado('pessoa@example.com');
    assert.deepEqual(a.post({acao:'perfil',sessao:convidado}).valor,{administrador:false});
    assert.equal(a.post({acao:'listarAcessos',sessao:convidado}).codigo,'ACESSO');
    assert.equal(a.post({acao:'autorizarAcesso',sessao:convidado,email:'outro@example.com'}).codigo,'ACESSO');
    assert.equal(a.post({acao:'revogarAcesso',sessao,email:'teste@example.com'}).codigo,'ACESSO');
    assert.equal(a.post({acao:'revogarAcesso',sessao,email:'pessoa@example.com'}).ok,true);
    assert.equal(a.post({acao:'ler',sessao:convidado}).codigo,'SESSAO');
    assert.equal(a.gravacoes(),0);
});

test('recusa acesso anônimo, assinatura adulterada e usuário revogado', () => {
    const a = ambiente();
    assert.equal(a.post({acao:'ler'}).codigo, 'SESSAO');
    assert.equal(a.post({acao:'ler',sessao:'a' + a.sessao}).codigo, 'SESSAO');
    assert.equal(a.post({acao:'escrever'}).codigo, 'SESSAO');
    assert.equal(a.post({acao:'ler',sessao:a.sessao}).ok, true);
    assert.ok(a.propriedades.has('MOBI_USUARIO_123'));
    a.propriedades.delete('MOBI_EMAILS');
    assert.equal(a.login().codigo, 'ACESSO');
    assert.equal(a.post({acao:'ler',sessao:a.sessao}).codigo, 'SESSAO');
    assert.equal(a.gravacoes(), 0);
});

test('login por senha exige token confirmado do projeto e e-mail autorizado e verificado', () => {
    function token(projeto) {
        const claims = {aud:projeto,iss:'https://securetoken.google.com/' + projeto,sub:'456',firebase:{sign_in_provider:'password'}};
        return 'header.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.assinatura';
    }
    const dados = {acao:'entrarSenha',idToken:token('mobifrota-teste')};
    const a = ambiente();
    const login = a.post(dados);
    assert.equal(login.ok, true);
    assert.equal(a.post({acao:'ler',sessao:login.valor}).ok, true);
    assert.equal(a.post({...dados,idToken:token('outro-projeto')}).codigo,'LOGIN');
    assert.equal(ambiente({status:401}).post(dados).codigo,'LOGIN');
    assert.equal(ambiente({conta:{email:'outra@example.com'}}).post(dados).codigo,'ACESSO');
    assert.equal(ambiente({conta:{disabled:true}}).post(dados).codigo,'ACESSO');
    assert.equal(ambiente({conta:{emailVerified:false}}).post(dados).codigo,'VERIFICAR_EMAIL');
});

test('lê quatro abas e acrescenta um veículo, rejeitando repetição e revisão antiga', () => {
    const a = ambiente();
    const { sessao } = a;
    const { rev, dados } = a.post({acao:'ler',sessao}).valor;
    assert.equal(Object.keys(dados).length, 4);
    dados.Veiculos.push({placa:'NEW1234',modelo:'Carro',kmBase:0});
    const salvar = {acao:'escrever',sessao,rev,dados};
    const novo = a.post(salvar);
    assert.equal(novo.ok, true);
    assert.equal(novo.valor.dados.Veiculos.length, 2);
    assert.equal(a.tabelas[0][1][3], 'preservar');
    assert.equal(a.post(salvar).codigo, 'CONFLITO');
    assert.equal(a.gravacoes(), 1);
});

test('preserva fórmulas e rejeita remoção implícita sem escrita parcial', () => {
    const a = ambiente();
    const { sessao } = a;
    a.formulas[0]['1:2'] = '=60+60';
    const { rev, dados } = a.post({acao:'ler',sessao}).valor;
    dados.Motoristas[0].meta = 42;
    dados.Veiculos[0].kmBase = 121;
    assert.equal(a.post({acao:'escrever',sessao,rev,dados}).codigo, 'FORMULA');
    dados.Veiculos = [];
    assert.equal(a.post({acao:'escrever',sessao,rev,dados}).ok, false);
    assert.equal(a.gravacoes(), 0);
    assert.equal(a.tabelas[1][1][3], 100);
});

test('remove somente o lançamento confirmado, preservando as outras abas', () => {
    const a = ambiente();
    const { sessao } = a;
    const { rev, dados } = a.post({acao:'ler',sessao}).valor;
    dados.Lancamentos.splice(0,1);
    const novo = a.post({acao:'escrever',sessao,rev,dados,exclusao:{aba:'Lancamentos',indice:0}});
    assert.equal(novo.ok,true);
    assert.equal(novo.valor.dados.Lancamentos.length,0);
    assert.equal(novo.valor.dados.Veiculos.length,1);
    assert.equal(novo.valor.dados.Manutencoes.length,1);
});

test('exclui somente o cadastro escolhido e seus registros vinculados', () => {
    for (const aba of ['Veiculos','Motoristas']) {
        const a = ambiente();
        const { sessao } = a;
        a.tabelas[2].push(['2026-11-30','OUT1234','Outra pessoa',5,15]);
        a.tabelas[3].push(['2026-11-30','OUT1234','Troca']);
        const { rev, dados } = a.post({acao:'ler',sessao}).valor;
        const exclusao = {aba,indice:0,cascata:true};
        assert.equal(a.post({acao:'escrever',sessao,rev,dados,exclusao:{aba,indice:0}}).codigo,'ATUALIZAR');
        const resposta = a.post({acao:'escrever',sessao,rev,dados,exclusao});
        assert.equal(resposta.ok, true);
        assert.equal(a.gravacoes(), 1);
        assert.deepEqual(resposta.valor.dados, {...dados, [aba]:[], Lancamentos:[dados.Lancamentos[1]],
            Manutencoes:aba === 'Veiculos' ? [dados.Manutencoes[1]] : dados.Manutencoes});
        assert.equal(a.tabelas[0][1][3], 'preservar');
        assert.equal(a.post({acao:'escrever',sessao,rev,dados,exclusao}).codigo,'CONFLITO');
    }
});

test('fórmula em registro vinculado cancela toda a exclusão em cascata', () => {
    const a = ambiente();
    const { sessao } = a;
    a.formulas[3]['1:2'] = '=A2';
    const { rev, dados } = a.post({acao:'ler',sessao}).valor;
    const resposta = a.post({acao:'escrever',sessao,rev,dados,exclusao:{aba:'Veiculos',indice:0,cascata:true}});
    assert.equal(resposta.codigo,'FORMULA');
    assert.equal(a.gravacoes(),0);
});

test('valida scripts, rotas PWA e dimensões dos quatro ícones', () => {
    for (const nome of ['auth.js','config.js','sw.js']) new vm.Script(ler(nome));
    for (const script of app.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(script[1]);
    assert.doesNotMatch(app, /\b(?:alert|confirm)\(|google\.script\.run|AKfycbw3/);
    assert.match(app, /<link rel="apple-touch-icon"/);
    assert.match(app, /@media \(max-width: 767px\)/);
    assert.match(app, /valor-negativo/);
    const manifest = JSON.parse(ler('manifest.webmanifest'));
    assert.equal(manifest.start_url, './');
    assert.equal(manifest.scope, './');
    assert.equal(manifest.display,'standalone');
    for (const icon of [...manifest.icons, {src:'icons/mobi-apple.png',sizes:'180x180'}]) {
        const png = readFileSync(new URL('../' + icon.src, import.meta.url));
        assert.equal(png.subarray(1,4).toString(),'PNG');
        assert.equal(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20), icon.sizes);
    }
});
