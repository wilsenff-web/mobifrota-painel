let sessao = null;

function base64url(bytes) {
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function entrar() {
    try {
        const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
        const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
        sessionStorage.setItem('mobi-oauth', JSON.stringify({ verifier, state }));
        const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        url.search = new URLSearchParams({
            client_id: MOBIFROTA.clientId, redirect_uri: MOBIFROTA.redirect,
            response_type: 'code', scope: 'openid email', state,
            code_challenge_method: 'S256', code_challenge: base64url(new Uint8Array(hash))
        });
        location.assign(url);
    } catch {
        document.getElementById('auth-status').textContent = 'Não foi possível iniciar o login.';
    }
}

async function api(acao, campos = {}) {
    let resposta;
    try {
        resposta = await fetch(MOBIFROTA.endpoint, {
            method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
            body: JSON.stringify({ acao, sessao, ...campos })
        });
    } catch {
        throw Error('Sem conexão com a planilha. Atualize os dados antes de tentar salvar novamente.');
    }
    const tipo = resposta.headers.get('content-type') || '';
    if (!resposta.ok || !tipo.includes('application/json')) throw Error('A API da planilha está indisponível.');
    const resultado = await resposta.json();
    if (!resultado.ok) {
        if (resultado.codigo === 'SESSAO') {
            sessao = null;
            setTimeout(() => location.replace(MOBIFROTA.redirect), 1500);
        }
        throw Error(resultado.erro);
    }
    return resultado.valor;
}

async function iniciarAutenticacao() {
    const status = document.getElementById('auth-status');
    const botao = document.getElementById('auth-button');
    if (!MOBIFROTA.endpoint || !MOBIFROTA.clientId) {
        status.textContent = 'A integração com o Google ainda precisa ser configurada.';
        return;
    }
    botao.disabled = false;
    const parametros = new URLSearchParams(location.search);
    if (!parametros.has('code') && !parametros.has('error')) return;
    history.replaceState(null, '', MOBIFROTA.redirect);
    try {
        const tentativa = JSON.parse(sessionStorage.getItem('mobi-oauth') || 'null');
        sessionStorage.removeItem('mobi-oauth');
        if (!tentativa || tentativa.state !== parametros.get('state') || !parametros.has('code')) {
            throw Error('Login cancelado ou expirado. Tente novamente.');
        }
        botao.disabled = true;
        status.textContent = 'Autenticando…';
        sessao = await api('entrar', { codigo: parametros.get('code'), verifier: tentativa.verifier });
        document.getElementById('auth-screen').hidden = true;
        document.getElementById('app').hidden = false;
        await triggerSync();
    } catch (erro) {
        status.textContent = erro.message;
        botao.disabled = false;
    }
}
