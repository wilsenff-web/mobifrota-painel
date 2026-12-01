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
        throw Object.assign(Error(resultado.erro), { codigo: resultado.codigo });
    }
    return resultado.valor;
}

async function autenticarFirebase(operacao, dados) {
    const url = 'https://identitytoolkit.googleapis.com/v1/accounts:' + operacao
        + '?key=' + encodeURIComponent(MOBIFROTA.firebaseApiKey);
    const resposta = await fetch(url, {
        method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dados)
    });
    const resultado = await resposta.json();
    if (!resposta.ok) {
        throw Object.assign(Error('Não foi possível concluir o acesso por senha.'), { firebase: resultado.error?.message });
    }
    return resultado;
}

async function abrirPainel() {
    document.getElementById('auth-screen').hidden = true;
    document.getElementById('app').hidden = false;
    api('perfil').then(perfil => {
        document.getElementById('access-button').hidden = !perfil.administrador;
    }).catch(() => {});
    await triggerSync();
}

async function atualizarAcessos(acao, email) {
    const dialogo = document.getElementById('access-dialog');
    const status = document.getElementById('access-status');
    const lista = document.getElementById('access-list');
    const botoes = [...dialogo.querySelectorAll('button[type="submit"], li button')];
    if (botoes.some(botao => botao.disabled)) return false;
    botoes.forEach(botao => botao.disabled = true);
    status.textContent = 'Aguarde…';
    try {
        const { emails, dono } = await api(acao, { email });
        lista.replaceChildren(...emails.map(endereco => {
            const linha = document.createElement('li');
            linha.className = 'flex flex-wrap items-center justify-between gap-2 border-t border-slate-700 pt-2';
            const nome = document.createElement('span');
            nome.className = 'break-all';
            nome.textContent = endereco === dono ? `${endereco} (proprietário)` : endereco;
            linha.append(nome);
            if (endereco !== dono) {
                const revogar = document.createElement('button');
                revogar.type = 'button';
                revogar.className = 'px-2 py-1 text-rose-300 border border-rose-400 rounded-lg';
                revogar.textContent = 'Revogar';
                revogar.addEventListener('click', async () => {
                    if (await confirmarExclusao(`Revogar o acesso de ${endereco}?`, 'Revogar')) await atualizarAcessos('revogarAcesso', endereco);
                });
                linha.append(revogar);
            }
            return linha;
        }));
        status.textContent = acao === 'autorizarAcesso' ? 'Acesso autorizado.' : acao === 'revogarAcesso' ? 'Acesso revogado.' : '';
        return true;
    } catch (erro) {
        status.textContent = erro.message;
        return false;
    } finally {
        botoes.forEach(botao => botao.disabled = false);
    }
}

function abrirAcessos() {
    document.getElementById('access-list').replaceChildren();
    document.getElementById('access-dialog').showModal();
    void atualizarAcessos('listarAcessos');
}

async function enviarAcesso(evento) {
    evento.preventDefault();
    const form = evento.currentTarget;
    if (await atualizarAcessos('autorizarAcesso', form.elements.email.value)) form.reset();
}

function alternarVisibilidadeSenha() {
    const campo = document.getElementById('auth-password');
    const botao = document.getElementById('auth-password-toggle');
    const mostrar = campo.type === 'password';
    campo.type = mostrar ? 'text' : 'password';
    botao.textContent = mostrar ? 'Ocultar senha' : 'Mostrar senha';
}

async function entrarComSenha(evento) {
    evento.preventDefault();
    const form = evento.currentTarget;
    const status = document.getElementById('auth-status');
    const acao = evento.submitter?.dataset.action;
    if (!form.elements.email.checkValidity()) {
        status.textContent = 'Informe um endereço de e-mail válido.';
        return;
    }
    const email = form.elements.email.value.trim();
    const password = form.elements.password.value;
    if (acao === 'cadastro' && password.length < 12) {
        status.textContent = 'Crie uma senha com pelo menos 12 caracteres.';
        return;
    }
    form.elements.password.value = '';
    if (form.elements.password.type === 'text') alternarVisibilidadeSenha();
    const botoes = [...form.querySelectorAll('button')];
    botoes.forEach(botao => botao.disabled = true);
    status.textContent = 'Aguarde…';
    try {
        if (acao === 'recuperar') {
            await autenticarFirebase('sendOobCode', { requestType: 'PASSWORD_RESET', email });
            status.textContent = 'Se houver uma conta para esse e-mail, você receberá um link para redefinir a senha.';
            return;
        }
        const conta = await autenticarFirebase(acao === 'cadastro' ? 'signUp' : 'signInWithPassword', {
            email, password, returnSecureToken: true
        });
        try {
            sessao = await api('entrarSenha', { idToken: conta.idToken });
        } catch (erro) {
            if (erro.codigo !== 'VERIFICAR_EMAIL') throw erro;
            await autenticarFirebase('sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: conta.idToken });
            status.textContent = 'Enviamos um link de confirmação. Depois de confirmar o e-mail, volte e entre com sua senha.';
            return;
        }
        await abrirPainel();
    } catch (erro) {
        if (acao === 'recuperar' && erro.firebase === 'EMAIL_NOT_FOUND') {
            status.textContent = 'Se houver uma conta para esse e-mail, você receberá um link para redefinir a senha.';
        } else if (erro.codigo) {
            status.textContent = erro.message;
        } else if (erro.firebase === 'TOO_MANY_ATTEMPTS_TRY_LATER') {
            status.textContent = 'Muitas tentativas. Aguarde antes de tentar novamente.';
        } else {
            status.textContent = 'Confira o e-mail e a senha. Se precisar, use “Esqueci a senha”.';
        }
    } finally {
        botoes.forEach(botao => botao.disabled = false);
    }
}

async function iniciarAutenticacao() {
    const status = document.getElementById('auth-status');
    const botao = document.getElementById('auth-button');
    if (MOBIFROTA.endpoint && MOBIFROTA.firebaseApiKey) {
        document.getElementById('auth-password-form').hidden = false;
        status.textContent = 'Use o e-mail autorizado para acessar a frota.';
    }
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
        await abrirPainel();
    } catch (erro) {
        status.textContent = erro.message;
        botao.disabled = false;
    }
}
